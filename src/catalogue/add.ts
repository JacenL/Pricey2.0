import { z } from "zod";
import { withoutAddress, type Step, type WritingDb } from "../db/client.ts";
import { storedFingerprint } from "./fingerprint.ts";
import { credit } from "./names.ts";
import { lookInput, priceInput, versionInput, webLink, type LookInput, type PriceInput, type VersionDetails } from "./types.ts";

export type Report = { added: string[]; refreshed: string[]; checked: string[]; unchanged: string[]; removed: string[]; refused: string[] };

type ParsedVersion = { label: string; json: string; prices: PriceInput[] };
type ParsedPicture = { url: string; credit?: string; sha256: string; width: number; height: number; vector: string };
type ParsedTwin = { maker: string; model: string; sourceUrl?: string };
type ParsedItem = {
  label: string; look: LookInput; different: string[]; versions: ParsedVersion[];
  pictures: ParsedPicture[]; hasPictures: boolean; picturesValid: boolean; twins: ParsedTwin[] | null; twinsValid: boolean; wrongPictures: string[];
};
type ExistingLook = { id: number; category: string; maker: string; model: string; checked_at: string | null; twins_checked_at: string | null };
type ExistingVersion = { id: number; details_key: string; checked_at: string | null };
type ExistingPrice = {
  id: number; version_id: number; condition: string; low_cents: number; high_cents: number; basis: string;
  evidence_count: number; source_url: string; source_name: string; source_credit: string | null;
  more_source_urls: string[]; provider: string; priced_on: string; checked_at: string | null;
};
type ExistingPicture = { id: number; look_id: number; url: string; sha256: string; has_fp: boolean };
type SavedState = {
  exact?: ExistingLook;
  similar: { look_id: number; maker: string; model: string }[];
  versionsByKey: Map<string, ExistingVersion>;
  pricesByKey: Map<string, ExistingPrice>;
  picturesBySha: Map<string, ExistingPicture>;
  lookTwinIds: Set<number>;
  outsideTwins: Map<string, string>;
};

const emptyReport = (): Report => ({ added: [], refreshed: [], checked: [], unchanged: [], removed: [], refused: [] });
const normName = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const lookLabel = (maker: string, model: string) => `${maker} ${model}`;
const errorText = (error: unknown) => withoutAddress(error instanceof Error ? error.message : "Database error");
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "must be a 64-character lowercase hex sha256");

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "is not valid";
  const field = issue.path.join(".");
  return withoutAddress(field ? `${field} ${issue.message}` : issue.message);
}

const itemShape = z.strictObject({
  category: z.unknown(), maker: z.unknown(), model: z.unknown(),
  different: z.array(z.unknown()).optional(),
  twins: z.array(z.unknown()).nullable(),
  versions: z.array(z.unknown()),
  pictures: z.array(z.unknown()).optional(),
  wrongPictures: z.array(z.unknown()).optional(),
});
const versionShape = z.strictObject({ details: z.record(z.string(), z.unknown()), prices: z.array(z.unknown()) });
const twinShape = z.strictObject({ maker: z.unknown(), model: z.unknown(), sourceUrl: webLink.optional() });
const pictureShape = z.strictObject({
  url: webLink, credit: credit(200).optional(), sha256: sha256Schema,
  width: z.int().positive().max(100_000, "must be at most 100,000"),
  height: z.int().positive().max(100_000, "must be at most 100,000"),
  fingerprint: z.array(z.number()),
});

function rawName(raw: unknown, index: number): string {
  if (typeof raw === "object" && raw !== null) {
    const { maker, model } = raw as { maker?: unknown; model?: unknown };
    const text = `${typeof maker === "string" ? maker : ""} ${typeof model === "string" ? model : ""}`.trim();
    if (text) return withoutAddress(text);
  }
  return `Item ${index + 1}`;
}

function samePrice(saved: ExistingPrice, incoming: PriceInput): boolean {
  return saved.condition === incoming.condition && saved.low_cents === incoming.lowCents &&
    saved.high_cents === incoming.highCents && saved.basis === incoming.basis &&
    saved.evidence_count === incoming.evidenceCount && saved.source_url === incoming.sourceUrl &&
    saved.source_name === incoming.sourceName && saved.source_credit === (incoming.sourceCredit ?? null) &&
    saved.more_source_urls.length === incoming.moreSourceUrls.length &&
    saved.more_source_urls.every((url, i) => url === incoming.moreSourceUrls[i]) &&
    saved.provider === incoming.provider && saved.priced_on === incoming.pricedOn;
}

/** Reads and validates one item using the shared catalogue rules. */
function readItem(raw: unknown, index: number, today: string): { ok: true; item: ParsedItem; refused: string[] } | { ok: false; refused: string } {
  const fallback = rawName(raw, index);
  const shape = itemShape.safeParse(raw);
  if (!shape.success) return { ok: false, refused: `${fallback}: ${firstIssue(shape.error)}.` };
  const lookRes = lookInput.safeParse({ category: shape.data.category, maker: shape.data.maker, model: shape.data.model });
  if (!lookRes.success) return { ok: false, refused: `${fallback}: ${firstIssue(lookRes.error)}.` };

  const look = lookRes.data;
  const label = lookLabel(look.maker, look.model);
  const refused: string[] = [];
  const parseVersion = versionInput(look.category);
  const parsePrice = priceInput(look.category, today);

  const versions: ParsedVersion[] = [];
  for (const rawVersion of shape.data.versions) {
    const vShape = versionShape.safeParse(rawVersion);
    if (!vShape.success) { refused.push(`${label}, version: ${firstIssue(vShape.error)}.`); continue; }
    const detailsRes = parseVersion.safeParse(vShape.data.details);
    if (!detailsRes.success) { refused.push(`${label}, version: ${firstIssue(detailsRes.error)}.`); continue; }
    const details: VersionDetails = detailsRes.data;
    const parts = Object.values(details);
    const vLabel = `${label}, ${parts.length ? parts.join(" ") : "unknown version"}`;
    const prices: PriceInput[] = [];
    const seen = new Set<string>();
    for (const rawPrice of vShape.data.prices) {
      const pRes = parsePrice.safeParse(rawPrice);
      if (!pRes.success) { refused.push(`${vLabel}, price: ${firstIssue(pRes.error)}.`); continue; }
      if (seen.has(pRes.data.condition)) { refused.push(`${vLabel}, ${pRes.data.condition} price: Appears twice in this item.`); continue; }
      seen.add(pRes.data.condition);
      prices.push(pRes.data);
    }
    versions.push({ label: vLabel, json: JSON.stringify(details), prices });
  }

  const pictures: ParsedPicture[] = [];
  let picturesValid = true;
  const seenShas = new Set<string>();
  for (const rawPic of shape.data.pictures ?? []) {
    const pShape = pictureShape.safeParse(rawPic);
    if (!pShape.success) { picturesValid = false; refused.push(`${label}, picture: ${firstIssue(pShape.error)}.`); continue; }
    if (seenShas.has(pShape.data.sha256)) { picturesValid = false; refused.push(`${label}, picture: Appears twice in this item.`); continue; }
    seenShas.add(pShape.data.sha256);
    try {
      const vector = storedFingerprint(pShape.data.fingerprint);
      pictures.push({ url: pShape.data.url, ...(pShape.data.credit ? { credit: pShape.data.credit } : {}), sha256: pShape.data.sha256, width: pShape.data.width, height: pShape.data.height, vector });
    } catch (error) {
      picturesValid = false;
      refused.push(`${label}, picture: fingerprint ${errorText(error)}.`);
    }
  }

  let twins: ParsedTwin[] | null = null;
  let twinsValid = true;
  if (shape.data.twins !== null) {
    twins = [];
    for (const rawTwin of shape.data.twins) {
      const tShape = twinShape.safeParse(rawTwin);
      if (!tShape.success) { twinsValid = false; refused.push(`${label}, twin: ${firstIssue(tShape.error)}.`); continue; }
      const tName = lookInput.safeParse({ category: look.category, maker: tShape.data.maker, model: tShape.data.model });
      if (!tName.success) { twinsValid = false; refused.push(`${label}, twin: ${firstIssue(tName.error)}.`); continue; }
      twins.push({ maker: tName.data.maker, model: tName.data.model, ...(tShape.data.sourceUrl ? { sourceUrl: tShape.data.sourceUrl } : {}) });
    }
  }

  const different: string[] = [];
  for (const entry of shape.data.different ?? []) {
    const res = z.string().min(1).safeParse(entry);
    if (!res.success) refused.push(`${label}, different: ${firstIssue(res.error)}.`);
    else different.push(res.data);
  }

  const wrongPictures: string[] = [];
  for (const entry of shape.data.wrongPictures ?? []) {
    const res = sha256Schema.safeParse(entry);
    if (!res.success) { picturesValid = false; refused.push(`${label}, wrongPictures: ${firstIssue(res.error)}.`); }
    else wrongPictures.push(res.data);
  }

  return { ok: true, item: { label, look, different, versions, pictures, hasPictures: shape.data.pictures !== undefined, picturesValid, twins, twinsValid, wrongPictures }, refused };
}

/** Loads what is currently saved for a look, including similar names. */
async function loadSaved(db: WritingDb, look: LookInput): Promise<SavedState> {
  const candidates = await db.query<ExistingLook & { look_id: number; exact: boolean }>(
    `select s.look_id, l.id, l.category, l.maker, l.model, l.checked_at, l.twins_checked_at,
            (l.maker_key = name_key($1) and l.model_key = name_key($2)) as exact
     from similar_looks($1, $2) s join looks l on l.id = s.look_id`,
    [look.maker, look.model],
  );
  const exact = candidates.find((c) => c.exact);
  const similar = candidates.filter((c) => !c.exact).map(({ look_id, maker, model }) => ({ look_id, maker, model }));
  if (!exact) {
    return { similar, versionsByKey: new Map(), pricesByKey: new Map(), picturesBySha: new Map(), lookTwinIds: new Set(), outsideTwins: new Map() };
  }
  const versions = await db.query<ExistingVersion>("select id, details_key, checked_at from versions where look_id = $1", [exact.id]);
  const prices = versions.length
    ? await db.query<ExistingPrice>(
        `select id, version_id, condition, low_cents, high_cents, basis, evidence_count, source_url, source_name,
                source_credit, more_source_urls, provider, priced_on, checked_at from prices where version_id = any($1::bigint[])`,
        [versions.map((v) => v.id)],
      )
    : [];
  const pics = await db.query<ExistingPicture>(
    "select r.id, r.look_id, r.url, r.sha256, exists(select from fingerprints_models_1 f where f.picture_id = r.id) as has_fp from reference_pictures r where r.look_id = $1",
    [exact.id],
  );
  const lookTwins = await db.query<{ other_id: number }>(
    "select case when look_id = $1 then twin_id else look_id end as other_id from look_twins where look_id = $1 or twin_id = $1",
    [exact.id],
  );
  const outsideRows = await db.query<{ maker_key: string; model_key: string; source_url: string }>(
    "select maker_key, model_key, source_url from outside_twins where look_id = $1",
    [exact.id],
  );
  return {
    exact, similar,
    versionsByKey: new Map(versions.map((v) => [v.details_key, v])),
    pricesByKey: new Map(prices.map((p) => [`${p.version_id}:${p.condition}`, p])),
    picturesBySha: new Map(pics.map((p) => [p.sha256, p])),
    lookTwinIds: new Set(lookTwins.map((r) => r.other_id)),
    outsideTwins: new Map(outsideRows.map((r) => [`${r.maker_key}\0${r.model_key}`, r.source_url])),
  };
}

const findLook = async (db: WritingDb, maker: string, model: string) =>
  (await db.query<{ id: number }>("select id from looks where maker_key = name_key($1) and model_key = name_key($2)", [maker, model]))[0];
const versionKeyOf = async (db: WritingDb, json: string) =>
  (await db.query<{ key: string }>("select version_key($1::text::jsonb) as key", [json]))[0]!.key;
const nameKeysOf = async (db: WritingDb, maker: string, model: string) =>
  (await db.query<{ maker_key: string; model_key: string }>("select name_key($1) as maker_key, name_key($2) as model_key", [maker, model]))[0]!;

/** Shared loop for addItems and checkItems: validates each item, loads saved state, isolates failures. */
async function forEachItem(
  db: WritingDb,
  input: unknown,
  today: string,
  work: (item: ParsedItem, saved: SavedState, report: Report) => Promise<void>,
): Promise<Report> {
  const report = emptyReport();
  if (!Array.isArray(input)) {
    report.refused.push("File: Expected a list of items.");
    return report;
  }
  for (const [index, raw] of input.entries()) {
    const read = readItem(raw, index, today);
    if (!read.ok) { report.refused.push(read.refused); continue; }
    report.refused.push(...read.refused);
    try {
      const saved = await loadSaved(db, read.item.look);
      if (saved.exact && saved.exact.category !== read.item.look.category) {
        report.refused.push(`${read.item.label}: Saved under category ${saved.exact.category}, not ${read.item.look.category}.`);
        continue;
      }
      await work(read.item, saved, report);
    } catch (error) {
      report.refused.push(`${read.item.label}: ${errorText(error)}.`);
    }
  }
  return report;
}

/** Saves twins after all items in the file are saved. */
async function saveTwins(db: WritingDb, pending: { lookId: number; label: string; twins: ParsedTwin[] }[], report: Report) {
  for (const entry of pending) {
    for (const twin of entry.twins) {
      const tLabel = `${entry.label}, twin ${lookLabel(twin.maker, twin.model)}`;
      try {
        const savedTwin = await findLook(db, twin.maker, twin.model);
        if (savedTwin) {
          if (savedTwin.id === entry.lookId) { report.refused.push(`${tLabel}: An item cannot be its own twin.`); continue; }
          const [low, high] = entry.lookId < savedTwin.id ? [entry.lookId, savedTwin.id] : [savedTwin.id, entry.lookId];
          const results = await db.together<{ n: number }>([
            ["select id from looks where id in ($1, $2) order by id for update", [low, high]],
            [
              `with inserted as (
                 insert into look_twins (look_id, twin_id) values ($1, $2)
                 on conflict (look_id, twin_id) do nothing returning look_id
               ),
               cleared as (
                 update looks set twins_checked_at = null where id in ($1, $2) and exists (select 1 from inserted)
               )
               select count(*)::int as n from inserted`,
              [low, high],
            ],
            ["delete from outside_twins where look_id = $1 and maker_key = name_key($2) and model_key = name_key($3) returning look_id", [entry.lookId, twin.maker, twin.model]],
          ]);
          if ((results[1]?.[0]?.n ?? 0) > 0) report.added.push(tLabel);
          else report.unchanged.push(tLabel);
        } else {
          if (!twin.sourceUrl) { report.refused.push(`${tLabel}: An outside twin needs a source link.`); continue; }
          const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
          const [existing] = await db.query<{ source_url: string }>(
            "select source_url from outside_twins where look_id = $1 and maker_key = $2 and model_key = $3",
            [entry.lookId, maker_key, model_key],
          );
          if (existing) {
            if (existing.source_url === twin.sourceUrl) report.unchanged.push(tLabel);
            else report.refused.push(`${tLabel}: Saved outside twin has a different source link.`);
          } else {
            const results = await db.together<{ n: number }>([
              ["select id from looks where id = $1 for update", [entry.lookId]],
              [
                `with inserted as (
                   insert into outside_twins (look_id, maker, model, source_url) values ($1, $2, $3, $4)
                   on conflict (look_id, maker_key, model_key) do nothing returning look_id
                 ),
                 cleared as (
                   update looks set twins_checked_at = null where id = $1 and exists (select 1 from inserted)
                 )
                 select count(*)::int as n from inserted`,
                [entry.lookId, twin.maker, twin.model, twin.sourceUrl],
              ],
            ]);
            if ((results[1]?.[0]?.n ?? 0) > 0) report.added.push(tLabel);
            else report.unchanged.push(tLabel);
          }
        }
      } catch (error) {
        report.refused.push(`${tLabel}: ${errorText(error)}.`);
      }
    }
  }
}

/** Saves items, versions, prices, pictures and fingerprints as not checked yet. */
export async function addItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  const pendingTwins: { lookId: number; label: string; twins: ParsedTwin[] }[] = [];
  const report = await forEachItem(db, input, today, async (item, saved, report) => {
    if (item.wrongPictures.length > 0) report.refused.push(`${item.label}, wrongPictures: Only used with check.`);
    const allowed = new Set(item.different.map(normName));
    const unlisted = saved.similar.filter((c) => !allowed.has(normName(`${c.maker} ${c.model}`)));
    if (unlisted.length > 0) {
      report.refused.push(`${item.label}: Similar items already exist: ${unlisted.map((c) => `${c.maker} ${c.model}`).join(", ")}.`);
      return;
    }

    const steps: Step[] = [];
    const pending = emptyReport();
    if (saved.exact) {
      steps.push(["select id from looks where id = $1 for update", [saved.exact.id]]);
      pending.unchanged.push(item.label);
    } else {
      steps.push(["insert into looks (category, maker, model) values ($1, $2, $3) on conflict (maker_key, model_key) do nothing", [item.look.category, item.look.maker, item.look.model]]);
      pending.added.push(item.label);
    }

    const seenKeys = new Set<string>();
    const refreshChecks: { stepIdx: number; label: string }[] = [];
    for (const version of item.versions) {
      const vKey = await versionKeyOf(db, version.json);
      if (seenKeys.has(vKey)) { report.refused.push(`${version.label}: Appears twice in this item.`); continue; }
      seenKeys.add(vKey);
      const existingVersion = saved.versionsByKey.get(vKey);
      if (existingVersion) pending.unchanged.push(version.label);
      else {
        steps.push([
          "insert into versions (look_id, details) select id, $3::text::jsonb from looks where maker_key = name_key($1) and model_key = name_key($2) on conflict (look_id, details_key) do nothing",
          [item.look.maker, item.look.model, version.json],
        ]);
        pending.added.push(version.label);
      }
      for (const price of version.prices) {
        const pLabel = `${version.label}, ${price.condition} price`;
        const savedPrice = existingVersion ? saved.pricesByKey.get(`${existingVersion.id}:${price.condition}`) : undefined;
        if (savedPrice) {
          if (samePrice(savedPrice, price)) { pending.unchanged.push(pLabel); continue; }
          if (price.pricedOn <= savedPrice.priced_on) {
            report.refused.push(`${pLabel}: An existing price has the same or a newer date with different facts.`);
            continue;
          }
          refreshChecks.push({ stepIdx: steps.length, label: pLabel });
          steps.push([
            `with deleted as (
               delete from prices where condition = $4 and priced_on < $14::date
                 and version_id = (select v.id from versions v join looks l on l.id = v.look_id
                                   where l.maker_key = name_key($1) and l.model_key = name_key($2) and v.details_key = version_key($3::text::jsonb))
               returning version_id
             ),
             inserted as (
               insert into prices (version_id, condition, low_cents, high_cents, basis, evidence_count, source_url, source_name, source_credit, more_source_urls, provider, priced_on)
               select version_id, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13, $14::date from deleted returning id
             )
             select count(*)::int as n from inserted`,
            [item.look.maker, item.look.model, version.json, price.condition, price.lowCents, price.highCents, price.basis, price.evidenceCount, price.sourceUrl, price.sourceName, price.sourceCredit ?? null, price.moreSourceUrls, price.provider, price.pricedOn],
          ]);
          continue;
        }
        pending.added.push(pLabel);
        steps.push([
          `insert into prices (version_id, condition, low_cents, high_cents, basis, evidence_count, source_url, source_name, source_credit, more_source_urls, provider, priced_on)
           select v.id, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13, $14::date from versions v join looks l on l.id = v.look_id
           where l.maker_key = name_key($1) and l.model_key = name_key($2) and v.details_key = version_key($3::text::jsonb)`,
          [item.look.maker, item.look.model, version.json, price.condition, price.lowCents, price.highCents, price.basis, price.evidenceCount, price.sourceUrl, price.sourceName, price.sourceCredit ?? null, price.moreSourceUrls, price.provider, price.pricedOn],
        ]);
      }
    }

    let touchedPicture = false;
    for (const pic of item.pictures) {
      const pLabel = `${item.label}, picture`;
      const [savedPic] = await db.query<{ look_id: number; url: string; credit: string | null; has_fp: boolean }>(
        "select r.look_id, r.url, r.credit, exists(select from fingerprints_models_1 f where f.picture_id = r.id) as has_fp from reference_pictures r where r.sha256 = $1",
        [pic.sha256],
      );
      if (savedPic && (!saved.exact || savedPic.look_id !== saved.exact.id)) {
        report.refused.push(`${pLabel}: This picture is already used by another item.`);
        continue;
      }
      const picCredit = pic.credit ?? null;
      if (savedPic && savedPic.has_fp && savedPic.url === pic.url && savedPic.credit === picCredit) {
        pending.unchanged.push(pLabel);
        continue;
      }
      if (savedPic && (savedPic.url !== pic.url || savedPic.credit !== picCredit)) {
        steps.push(
          ["delete from reference_pictures where sha256 = $1 and look_id = $2", [pic.sha256, savedPic.look_id]],
          ["insert into reference_pictures (look_id, url, credit, sha256, width, height) values ($1, $2, $3, $4, $5, $6)", [savedPic.look_id, pic.url, picCredit, pic.sha256, pic.width, pic.height]],
        );
        pending.refreshed.push(pLabel);
        touchedPicture = true;
      } else {
        if (!savedPic) {
          steps.push([
            "insert into reference_pictures (look_id, url, credit, sha256, width, height) select id, $3, $4, $5, $6, $7 from looks where maker_key = name_key($1) and model_key = name_key($2) on conflict (sha256) do nothing",
            [item.look.maker, item.look.model, pic.url, picCredit, pic.sha256, pic.width, pic.height],
          ]);
        }
        pending.added.push(pLabel);
        touchedPicture = true;
      }
      steps.push([
        "insert into fingerprints_models_1 (picture_id, numbers) select id, $2::vector from reference_pictures where sha256 = $1 on conflict (picture_id) do nothing",
        [pic.sha256, pic.vector],
      ]);
    }

    if (touchedPicture) {
      steps.push(["update looks set checked_at = null, twins_checked_at = null where id = (select id from looks where maker_key = name_key($1) and model_key = name_key($2))", [item.look.maker, item.look.model]]);
    }
    const results = steps.length > 0 ? await db.together<{ n: number }>(steps) : [];
    for (const check of refreshChecks) {
      if ((results[check.stepIdx]?.[0]?.n ?? 0) > 0) report.refreshed.push(check.label);
      else report.refused.push(`${check.label}: A newer or same-date price already exists.`);
    }
    report.added.push(...pending.added);
    report.refreshed.push(...pending.refreshed);
    report.unchanged.push(...pending.unchanged);

    if (item.twins !== null && item.twins.length > 0) {
      const savedLook = saved.exact ?? await findLook(db, item.look.maker, item.look.model);
      if (savedLook) pendingTwins.push({ lookId: savedLook.id, label: item.label, twins: item.twins });
    }
  });
  await saveTwins(db, pendingTwins, report);
  return report;
}

/** Marks items, versions, prices and twins as checked when the file matches what is saved. Adds nothing. */
export async function checkItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  return forEachItem(db, input, today, async (item, saved, report) => {
    if (!saved.exact) { report.refused.push(`${item.label}: Not found in the database.`); return; }

    type Outcome = { stepIdx: number; label: string; wasChecked: boolean; reason: string };
    const outcomes: Outcome[] = [];
    const steps: Step[] = [["select id from looks where id = $1 for update", [saved.exact.id]]];
    const filePics = new Map(item.pictures.map((p) => [p.sha256, p.url]));
    const toDelete = new Set<string>();
    let picturesValid = item.picturesValid;
    for (const sha of new Set(item.wrongPictures)) {
      const pLabel = `${item.label}, picture ${sha.slice(0, 8)}`;
      if (filePics.has(sha)) {
        picturesValid = false;
        report.refused.push(`${pLabel}: Listed in both pictures and wrongPictures.`);
      } else if (!saved.picturesBySha.has(sha)) {
        report.refused.push(`${pLabel}: Is not saved for this item.`);
      } else {
        toDelete.add(sha);
      }
    }
    const deleteIdx = toDelete.size > 0 ? steps.length : -1;
    if (toDelete.size > 0) {
      steps.push(["delete from reference_pictures where look_id = $1 and sha256 = any($2::text[]) returning sha256", [saved.exact.id, [...toDelete]]]);
    }

    const wasLookChecked = !!saved.exact.checked_at;
    if (!picturesValid) {
      report.refused.push(`${item.label}, pictures: Some picture entries are invalid or contradictory.`);
    } else if (wasLookChecked && !item.hasPictures) {
      outcomes.push({ stepIdx: steps.length, label: item.label, wasChecked: true, reason: "changed meanwhile." });
      steps.push(["update looks set checked_at = checked_at where id = $1 and checked_at is not null returning id", [saved.exact.id]]);
    } else {
      const shas = item.pictures.map((p) => p.sha256);
      const urls = item.pictures.map((p) => p.url);
      outcomes.push({ stepIdx: steps.length, label: item.label, wasChecked: wasLookChecked, reason: "Saved pictures do not match the file." });
      steps.push([
        `update looks l set checked_at = coalesce(l.checked_at, now())
         where l.id = $1 and ($5::boolean = false or l.checked_at is not null)
           and (select count(*) from reference_pictures r where r.look_id = l.id) = $2::int
           and (select count(*) from reference_pictures r join unnest($3::text[], $4::text[]) as f(sha256, url)
                on r.sha256 = f.sha256 and r.url = f.url where r.look_id = l.id) = $2::int
         returning l.id`,
        [saved.exact.id, item.pictures.length, shas, urls, wasLookChecked],
      ]);
    }

    const seenKeys = new Set<string>();
    for (const version of item.versions) {
      const vKey = await versionKeyOf(db, version.json);
      if (seenKeys.has(vKey)) { report.refused.push(`${version.label}: Appears twice in this item.`); continue; }
      seenKeys.add(vKey);
      const existingVersion = saved.versionsByKey.get(vKey);
      if (!existingVersion) { report.refused.push(`${version.label}: Not found in the database.`); continue; }
      outcomes.push({ stepIdx: steps.length, label: version.label, wasChecked: !!existingVersion.checked_at, reason: "changed meanwhile." });
      steps.push(["update versions set checked_at = coalesce(checked_at, now()) where id = $1 returning id", [existingVersion.id]]);
      for (const price of version.prices) {
        const pLabel = `${version.label}, ${price.condition} price`;
        const savedPrice = saved.pricesByKey.get(`${existingVersion.id}:${price.condition}`);
        if (!savedPrice) report.refused.push(`${pLabel}: Not found in the database.`);
        else if (!samePrice(savedPrice, price)) report.refused.push(`${pLabel}: Saved price has different facts.`);
        else {
          outcomes.push({ stepIdx: steps.length, label: pLabel, wasChecked: !!savedPrice.checked_at, reason: "changed meanwhile." });
          steps.push([
            `update prices set checked_at = coalesce(checked_at, now())
             where id = $1 and condition = $2 and low_cents = $3 and high_cents = $4 and basis = $5
               and evidence_count = $6 and source_url = $7 and source_name = $8
               and source_credit is not distinct from $9 and more_source_urls = $10::text[]
               and provider = $11 and priced_on = $12::date
             returning id`,
            [savedPrice.id, price.condition, price.lowCents, price.highCents, price.basis, price.evidenceCount, price.sourceUrl, price.sourceName, price.sourceCredit ?? null, price.moreSourceUrls, price.provider, price.pricedOn],
          ]);
        }
      }
    }

    if (item.twins !== null) {
      const tLabel = `${item.label}, twins check`;
      if (!item.twinsValid) report.refused.push(`${tLabel}: Some twin entries are invalid.`);
      else {
        const wantedLookIds = new Set<number>();
        const wantedOutside = new Map<string, { makerKey: string; modelKey: string; url: string | null }>();
        for (const twin of item.twins) {
          const found = await findLook(db, twin.maker, twin.model);
          if (found) wantedLookIds.add(found.id);
          else {
            const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
            wantedOutside.set(`${maker_key}\0${model_key}`, { makerKey: maker_key, modelKey: model_key, url: twin.sourceUrl ?? null });
          }
        }
        const outsideList = [...wantedOutside.values()];
        const wasChecked = !!saved.exact.twins_checked_at;
        outcomes.push({
          stepIdx: steps.length,
          label: tLabel,
          wasChecked,
          reason: wasChecked ? "changed meanwhile." : "Twins in file do not match the twins saved in the database.",
        });
        steps.push([
          `update looks l set twins_checked_at = coalesce(l.twins_checked_at, now())
           where l.id = $1
             and ($8::boolean = false or l.twins_checked_at is not null)
             and (select count(*) from look_twins t where l.id in (t.look_id, t.twin_id)) = $2::int
             and (select count(*) from look_twins t where l.id in (t.look_id, t.twin_id)
                  and (case when t.look_id = l.id then t.twin_id else t.look_id end) = any($3::bigint[])) = $2::int
             and (select count(*) from outside_twins o where o.look_id = l.id) = $4::int
             and (select count(*) from outside_twins o
                  join unnest($5::text[], $6::text[], $7::text[]) as f(maker_key, model_key, source_url)
                    on o.maker_key = f.maker_key and o.model_key = f.model_key and (f.source_url is null or o.source_url = f.source_url)
                  where o.look_id = l.id) = $4::int
           returning l.id`,
          [
            saved.exact.id,
            wantedLookIds.size,
            [...wantedLookIds],
            outsideList.length,
            outsideList.map((o) => o.makerKey),
            outsideList.map((o) => o.modelKey),
            outsideList.map((o) => o.url),
            wasChecked,
          ],
        ]);
      }
    }

    const results = await db.together(steps);
    if (deleteIdx >= 0) {
      for (const row of (results[deleteIdx] ?? []) as { sha256: string }[]) {
        report.removed.push(`${item.label}, picture ${row.sha256.slice(0, 8)}`);
      }
    }
    for (const outcome of outcomes) {
      if ((results[outcome.stepIdx]?.length ?? 0) > 0) {
        if (outcome.wasChecked) report.unchanged.push(outcome.label);
        else report.checked.push(outcome.label);
      } else {
        const part = outcome.reason === "Saved pictures do not match the file." ? `${outcome.label}, pictures` : outcome.label;
        report.refused.push(`${part}: ${outcome.reason}`);
      }
    }
  });
}

export function formatReport(report: Report): string {
  const sections: [string, string[]][] = [
    ["Added", report.added], ["Refreshed", report.refreshed], ["Checked", report.checked],
    ["Unchanged", report.unchanged], ["Removed", report.removed], ["Refused", report.refused],
  ];
  return sections
    .filter(([, entries]) => entries.length > 0)
    .map(([title, entries]) => `${title} (${entries.length}):\n${entries.map((entry) => `  - ${withoutAddress(entry)}`).join("\n")}`)
    .join("\n\n");
}
