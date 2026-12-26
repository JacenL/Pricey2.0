import { z } from "zod";
import { withoutAddress, type Step, type WritingDb } from "../db/client.ts";
import { storedFingerprint } from "./fingerprint.ts";
import { credit, label as catalogueLabel } from "./names.ts";
import { lookInput, priceInput, versionInput, webLink, type LookInput, type PriceInput, type VersionDetails } from "./types.ts";

export type Report = { added: string[]; refreshed: string[]; checked: string[]; unchanged: string[]; removed: string[]; refused: string[]; recognition: string[] };

type ParsedVersion = { label: string; json: string; prices: PriceInput[] };
type ParsedPicture = { url: string; credit?: string; sha256: string; width: number; height: number; vector: string };
type ParsedName = { words: string; vector: string };
type ParsedTwin = { maker: string; model: string; sourceUrl?: string };
type ParsedItem = {
  label: string; look: LookInput; different: string[]; versions: ParsedVersion[];
  pictures: ParsedPicture[]; hasPictures: boolean; picturesValid: boolean; twins: ParsedTwin[] | null; twinsValid: boolean; wrongPictures: string[];
  name: ParsedName | null; nameValid: boolean;
  /** Read from the raw entries, malformed ones too, in lower case. */
  pictureShas: Set<string>; wrongShas: Set<string>; entriesValid: boolean;
};
type ExistingLook = { id: number; category: string; maker: string; model: string; checked_at: string | null; twins_checked_at: string | null };
type ExistingVersion = { id: number; details_key: string; checked_at: string | null };
type ExistingPrice = {
  id: number; version_id: number; condition: string; low_cents: number; high_cents: number; basis: string;
  evidence_count: number; source_url: string; source_name: string; source_credit: string | null;
  more_source_urls: string[]; provider: string; priced_on: string; checked_at: string | null;
};
type ExistingPicture = { id: number; look_id: number; url: string; credit: string | null; sha256: string; width: number; height: number; has_fp: boolean };
type SavedState = {
  hash: string;
  state: unknown[];
  exact?: ExistingLook;
  similar: { look_id: number; maker: string; model: string }[];
  versionsByKey: Map<string, ExistingVersion>;
  pricesByKey: Map<string, ExistingPrice>;
  picturesBySha: Map<string, ExistingPicture>;
  lookTwinIds: Set<number>;
  outsideTwins: Map<string, string>;
  savedWords?: string;
};

/**
 * The one lock every save takes, so the guard below stays true until the transaction ends.
 * Only this tool writes these tables today. Any other code that writes to them later must
 * take the same lock: `select pg_advisory_xact_lock(CATALOGUE_LOCK)` first in its transaction.
 */
export const CATALOGUE_LOCK = 7003003;
const STALE_MSG = "Something else changed this item meanwhile. Run the file again.";
const SHOWN_REFUSALS = 20;
const emptyReport = (): Report => ({ added: [], refreshed: [], checked: [], unchanged: [], removed: [], refused: [], recognition: [] });
const normName = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const lookLabel = (maker: string, model: string) => `${maker} ${model}`;
const errorText = (error: unknown) => withoutAddress(error instanceof Error ? error.message : "Database error");
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "must be a 64-character lowercase hex sha256");

const STATE_SQL = `
  select md5(jsonb_build_object(
    'similar', coalesce((select jsonb_agg(jsonb_build_array(l.id, l.category, l.maker, l.model, l.checked_at, l.twins_checked_at) order by l.id)
      from similar_looks($1, $2) s join looks l on l.id = s.look_id), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(jsonb_build_array(v.id, v.details_key, v.checked_at) order by v.id)
      from versions v join looks l on l.id = v.look_id where l.maker_key = name_key($1) and l.model_key = name_key($2)), '[]'::jsonb),
    'prices', coalesce((select jsonb_agg(jsonb_build_array(p.id, p.version_id, p.condition, p.low_cents, p.high_cents, p.basis, p.evidence_count, p.source_url, p.source_name, p.source_credit, p.more_source_urls, p.provider, p.priced_on, p.checked_at) order by p.id)
      from prices p join versions v on v.id = p.version_id join looks l on l.id = v.look_id where l.maker_key = name_key($1) and l.model_key = name_key($2)), '[]'::jsonb),
    'pictures', coalesce((select jsonb_agg(jsonb_build_array(r.id, r.url, r.credit, r.sha256, r.width, r.height, f.numbers::text) order by r.id)
      from reference_pictures r join looks l on l.id = r.look_id left join fingerprints_models_1 f on f.picture_id = r.id
      where l.maker_key = name_key($1) and l.model_key = name_key($2)), '[]'::jsonb),
    'name', coalesce((select jsonb_agg(jsonb_build_array(n.words, n.numbers::text))
      from name_fingerprints_models_1 n join looks l on l.id = n.look_id where l.maker_key = name_key($1) and l.model_key = name_key($2)), '[]'::jsonb),
    'look_twins', coalesce((select jsonb_agg(jsonb_build_array(t.look_id, t.twin_id) order by t.look_id, t.twin_id)
      from look_twins t join looks l on l.id in (t.look_id, t.twin_id) where l.maker_key = name_key($1) and l.model_key = name_key($2)), '[]'::jsonb),
    'outside_twins', coalesce((select jsonb_agg(jsonb_build_array(o.maker_key, o.model_key, o.source_url) order by o.maker_key, o.model_key)
      from outside_twins o join looks l on l.id = o.look_id where l.maker_key = name_key($1) and l.model_key = name_key($2)), '[]'::jsonb),
    'sha_owners', coalesce((select jsonb_agg(jsonb_build_array(r.sha256, r.look_id, r.url, r.credit, r.width, r.height, exists(select from fingerprints_models_1 f where f.picture_id = r.id)) order by r.sha256)
      from reference_pictures r where r.sha256 = any($3::text[])), '[]'::jsonb),
    'twin_looks', coalesce((select jsonb_agg(l.id order by l.id)
      from jsonb_to_recordset($4::text::jsonb) as t(maker text, model text)
      join looks l on l.maker_key = name_key(t.maker) and l.model_key = name_key(t.model)), '[]'::jsonb)
  )::text) as hash
`;

const isStaleError = (error: unknown) =>
  (error as { code?: string })?.code === "22012" || (error instanceof Error && /division by zero/i.test(error.message));

const stateParams = (maker: string, model: string, shas: string[], twins: ParsedTwin[]) => [maker, model, shas, JSON.stringify(twins)];

/** Runs the steps only if nothing the decisions rest on has changed since \`hash\` was read. */
async function runGuarded(db: WritingDb, state: unknown[], hash: string, steps: Step[]) {
  try {
    await db.together([
      ["select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]],
      [`select 1 / count(*) as ok from (${STATE_SQL}) s where s.hash = $5`, [...state, hash]],
      ...steps,
    ]);
  } catch (error) {
    if (isStaleError(error)) throw new Error(STALE_MSG);
    throw error;
  }
}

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
  words: z.unknown().optional(),
  nameFingerprint: z.unknown().optional(),
});
// Not z.record: it silently drops "__proto__". The object goes on as it is, so the strict schema sees every key.
const plainObject = z.custom<object>((value) => typeof value === "object" && value !== null && !Array.isArray(value), "must be an object");
const versionShape = z.strictObject({ details: plainObject, prices: z.array(z.unknown()) });
const twinShape = z.strictObject({ maker: z.unknown(), model: z.unknown(), sourceUrl: webLink.optional() });
const pictureShape = z.strictObject({
  url: webLink, credit: credit(200).optional(), sha256: sha256Schema,
  width: z.int().positive().max(100_000, "must be at most 100,000"),
  height: z.int().positive().max(100_000, "must be at most 100,000"),
  fingerprint: z.array(z.number()),
});

/** What can be seen, made into numbers by scripts/fingerprint-names.py. */
// The length is checked before any entry, so a huge list costs nothing. storedFingerprint checks the entries.
const nameNumbers = z.custom<number[]>((value) => Array.isArray(value) && value.length === 512, "must be a list of 512 numbers");
const nameShape = z.strictObject({ words: catalogueLabel(200, 40), nameFingerprint: nameNumbers });

function rawName(raw: unknown, index: number): string {
  if (typeof raw === "object" && raw !== null) {
    const { maker, model } = raw as { maker?: unknown; model?: unknown };
    const text = `${typeof maker === "string" ? maker : ""} ${typeof model === "string" ? model : ""}`.trim();
    if (text) return withoutAddress(text);
  }
  return `Item ${index + 1}`;
}

/** The sha256 an entry seems to name, however broken the rest of it is. */
function readableSha(value: unknown): string[] {
  return typeof value === "string" ? [value.trim().toLowerCase()] : [];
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
      pictures.push({ url: pShape.data.url, ...(pShape.data.credit !== undefined ? { credit: pShape.data.credit } : {}), sha256: pShape.data.sha256, width: pShape.data.width, height: pShape.data.height, vector });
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

  let name: ParsedName | null = null;
  let nameValid = true;
  const { words, nameFingerprint } = shape.data;
  if (words !== undefined || nameFingerprint !== undefined) {
    const nLabel = `${label}, name fingerprint`;
    const res = nameShape.safeParse({ words, nameFingerprint });
    nameValid = false;
    if (words === undefined || nameFingerprint === undefined) refused.push(`${nLabel}: words and nameFingerprint go together.`);
    else if (!res.success) refused.push(`${nLabel}: ${firstIssue(res.error)}.`);
    else {
      try {
        name = { words: res.data.words, vector: storedFingerprint(res.data.nameFingerprint) };
        nameValid = true;
      } catch (error) {
        refused.push(`${nLabel}: ${errorText(error)}.`);
      }
    }
  }

  const pictureShas = new Set((shape.data.pictures ?? []).flatMap((entry) => readableSha((entry as { sha256?: unknown } | null)?.sha256)));
  const wrongShas = new Set((shape.data.wrongPictures ?? []).flatMap(readableSha));

  // So far only refused entries have made picturesValid false.
  return { ok: true, item: { name, nameValid, label, look, different, versions, pictures, hasPictures: shape.data.pictures !== undefined, picturesValid, twins, twinsValid, wrongPictures, pictureShas, wrongShas, entriesValid: picturesValid }, refused };
}

/** Loads the snapshot hash first, then everything currently saved for a look. */
async function loadSaved(db: WritingDb, look: LookInput, shas: string[], twins: ParsedTwin[]): Promise<SavedState> {
  const state = stateParams(look.maker, look.model, shas, twins);
  const [snap] = await db.query<{ hash: string }>(STATE_SQL, state);
  const hash = snap!.hash;
  const candidates = await db.query<ExistingLook & { look_id: number; exact: boolean }>(
    `select s.look_id, l.id, l.category, l.maker, l.model, l.checked_at, l.twins_checked_at,
            (l.maker_key = name_key($1) and l.model_key = name_key($2)) as exact
     from similar_looks($1, $2) s join looks l on l.id = s.look_id`,
    [look.maker, look.model],
  );
  const exact = candidates.find((c) => c.exact);
  const similar = candidates.filter((c) => !c.exact).map(({ look_id, maker, model }) => ({ look_id, maker, model }));
  if (!exact) {
    return { hash, state, similar, versionsByKey: new Map(), pricesByKey: new Map(), picturesBySha: new Map(), lookTwinIds: new Set(), outsideTwins: new Map() };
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
    "select r.id, r.look_id, r.url, r.credit, r.sha256, r.width, r.height, exists(select from fingerprints_models_1 f where f.picture_id = r.id) as has_fp from reference_pictures r where r.look_id = $1",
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
  const [savedName] = await db.query<{ words: string }>("select words from name_fingerprints_models_1 where look_id = $1", [exact.id]);
  return {
    hash, state, exact, similar,
    savedWords: savedName?.words,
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

/** Refuses a twin that stands twice in one item, however it is spelled. The list is then not checked. */
async function dropRepeatedTwins(db: WritingDb, item: ParsedItem, report: Report) {
  if (!item.twins) return;
  const seen = new Set<string>();
  const once: ParsedTwin[] = [];
  for (const twin of item.twins) {
    const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
    const key = `${maker_key}\0${model_key}`;
    if (seen.has(key)) {
      item.twinsValid = false;
      report.refused.push(`${item.label}, twin ${lookLabel(twin.maker, twin.model)}: Appears twice in this item.`);
      continue;
    }
    seen.add(key);
    once.push(twin);
  }
  item.twins = once;
}

/** A spread into push() passes every entry as an argument, and a long list ends the run. */
function append(target: string[], entries: Iterable<string>) {
  for (const entry of entries) target.push(entry);
}

type ItemReport = { label: string; report: Report };

/** One report from those of the items, with a very long list of refusals cut short. */
function combine(items: ItemReport[]): Report {
  const all = emptyReport();
  for (const { label, report } of items) {
    for (const part of ["added", "refreshed", "checked", "unchanged", "removed", "recognition"] as const) append(all[part], report[part]);
    append(all.refused, report.refused.slice(0, SHOWN_REFUSALS));
    const more = report.refused.length - SHOWN_REFUSALS;
    if (more > 0) all.refused.push(`${label}: And ${more} more refusals.`);
  }
  return all;
}

/** Shared loop for addItems and checkItems: validates each item, loads saved state, isolates failures. */
async function forEachItem(
  db: WritingDb,
  input: unknown,
  today: string,
  work: (item: ParsedItem, saved: SavedState, report: Report) => Promise<void>,
): Promise<ItemReport[]> {
  if (!Array.isArray(input)) {
    return [{ label: "File", report: { ...emptyReport(), refused: ["File: Expected a list of items."] } }];
  }
  const items: ItemReport[] = [];
  for (const [index, raw] of input.entries()) {
    const own: ItemReport = { label: `Item ${index + 1}`, report: emptyReport() };
    const { report } = own;
    items.push(own);
    try {
      own.label = rawName(raw, index);
      const read = readItem(raw, index, today);
      if (!read.ok) { report.refused.push(read.refused); continue; }
      own.label = read.item.label;
      append(report.refused, read.refused);
      const shas = read.item.pictures.map((p) => p.sha256);
      await dropRepeatedTwins(db, read.item, report);
      const saved = await loadSaved(db, read.item.look, shas, read.item.twins ?? []);
      if (saved.exact && saved.exact.category !== read.item.look.category) {
        report.refused.push(`${read.item.label}: Saved under category ${saved.exact.category}, not ${read.item.look.category}.`);
        continue;
      }
      await work(read.item, saved, report);
    } catch (error) {
      report.refused.push(`${own.label}: ${errorText(error)}${isStaleError(error) || (error instanceof Error && error.message === STALE_MSG) ? "" : "."}`);
    }
  }
  return items;
}

type PendingTwins = { look: LookInput; label: string; twins: ParsedTwin[]; report: Report };

/** Saves twins after all items in the file are saved, re-reading the snapshot for each twin. */
async function saveTwins(db: WritingDb, pending: PendingTwins[]) {
  for (const entry of pending) {
    const { report } = entry;
    for (const twin of entry.twins) {
      const tLabel = `${entry.label}, twin ${lookLabel(twin.maker, twin.model)}`;
      try {
        const state = stateParams(entry.look.maker, entry.look.model, [], [twin]);
        const [snap] = await db.query<{ hash: string }>(STATE_SQL, state);
        const savedLook = await findLook(db, entry.look.maker, entry.look.model);
        if (!savedLook) { report.refused.push(`${tLabel}: Item is not saved.`); continue; }
        const savedTwin = await findLook(db, twin.maker, twin.model);
        if (savedTwin) {
          if (savedTwin.id === savedLook.id) { report.refused.push(`${tLabel}: An item cannot be its own twin.`); continue; }
          const [low, high] = savedLook.id < savedTwin.id ? [savedLook.id, savedTwin.id] : [savedTwin.id, savedLook.id];
          const exists = (await db.query("select 1 from look_twins where look_id = $1 and twin_id = $2", [low, high])).length > 0;
          const forget = "delete from outside_twins where look_id = $1 and maker_key = name_key($2) and model_key = name_key($3)";
          const steps: Step[] = [
            [forget, [savedLook.id, twin.maker, twin.model]],
            [forget, [savedTwin.id, entry.look.maker, entry.look.model]],
          ];
          if (!exists) {
            steps.unshift(
              ["insert into look_twins (look_id, twin_id) values ($1, $2) on conflict do nothing", [low, high]],
              ["update looks set twins_checked_at = null where id in ($1, $2)", [low, high]],
            );
          }
          await runGuarded(db, state, snap!.hash, steps);
          if (exists) report.unchanged.push(tLabel);
          else report.added.push(tLabel);
        } else {
          if (!twin.sourceUrl) { report.refused.push(`${tLabel}: An outside twin needs a source link.`); continue; }
          const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
          const [existing] = await db.query<{ source_url: string }>(
            "select source_url from outside_twins where look_id = $1 and maker_key = $2 and model_key = $3",
            [savedLook.id, maker_key, model_key],
          );
          if (existing) {
            await runGuarded(db, state, snap!.hash, []);
            if (existing.source_url === twin.sourceUrl) report.unchanged.push(tLabel);
            else report.refused.push(`${tLabel}: Saved outside twin has a different source link.`);
          } else {
            await runGuarded(db, state, snap!.hash, [
              ["insert into outside_twins (look_id, maker, model, source_url) values ($1, $2, $3, $4)", [savedLook.id, twin.maker, twin.model, twin.sourceUrl]],
              ["update looks set twins_checked_at = null where id = $1", [savedLook.id]],
            ]);
            report.added.push(tLabel);
          }
        }
      } catch (error) {
        report.refused.push(`${tLabel}: ${errorText(error)}${error instanceof Error && error.message === STALE_MSG ? "" : "."}`);
      }
    }
  }
}

/** How many of these items the app could recognise once they are checked, and what the others lack. */
async function recognition(db: WritingDb, items: { look: LookInput; label: string }[]): Promise<string[]> {
  const found = new Map<number, string[]>();
  const without: string[] = [];
  for (const { look, label } of items) {
    const [row] = await db.query<{ id: number; picture: boolean; name: boolean; price: boolean }>(
      `select l.id,
         exists(select from reference_pictures r join fingerprints_models_1 f on f.picture_id = r.id where r.look_id = l.id) as picture,
         exists(select from name_fingerprints_models_1 n where n.look_id = l.id) as name,
         exists(select from versions v join prices p on p.version_id = v.id where v.look_id = l.id) as price
       from looks l where l.maker_key = name_key($1) and l.model_key = name_key($2)`,
      [look.maker, look.model],
    );
    if (!row || found.has(row.id)) continue;
    const missing = [row.picture ? "" : "no picture", row.name ? "" : "no name fingerprint", row.price ? "" : "no price"].filter(Boolean);
    found.set(row.id, missing);
    if (missing.length) without.push(`${label}: ${missing.join(", ")}.`);
  }
  if (found.size === 0) return [];
  return [`The app could recognise ${found.size - without.length} of ${found.size} items once they are checked.`, ...without];
}

/** Saves items, versions, prices, pictures and fingerprints as not checked yet. */
export async function addItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  const pendingTwins: PendingTwins[] = [];
  const savedItems: { look: LookInput; label: string }[] = [];
  const items = await forEachItem(db, input, today, async (item, saved, report) => {
    if (item.wrongPictures.length > 0) report.refused.push(`${item.label}, wrongPictures: Only used with check.`);
    const allowed = new Set(item.different.map(normName));
    const unlisted = saved.exact ? [] : saved.similar.filter((c) => !allowed.has(normName(`${c.maker} ${c.model}`)));
    if (unlisted.length > 0) {
      report.refused.push(`${item.label}: Similar items already exist: ${unlisted.map((c) => `${c.maker} ${c.model}`).join(", ")}.`);
      return;
    }

    const steps: Step[] = [];
    const pending = emptyReport();
    if (saved.exact) pending.unchanged.push(item.label);
    else {
      steps.push(["insert into looks (category, maker, model) values ($1, $2, $3)", [item.look.category, item.look.maker, item.look.model]]);
      pending.added.push(item.label);
    }

    const seenKeys = new Set<string>();
    for (const version of item.versions) {
      const vKey = await versionKeyOf(db, version.json);
      if (seenKeys.has(vKey)) { report.refused.push(`${version.label}: Appears twice in this item.`); continue; }
      seenKeys.add(vKey);
      const existingVersion = saved.versionsByKey.get(vKey);
      if (existingVersion) pending.unchanged.push(version.label);
      else {
        steps.push([
          "insert into versions (look_id, details) select id, $3::text::jsonb from looks where maker_key = name_key($1) and model_key = name_key($2)",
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
          steps.push(["delete from prices where id = $1", [savedPrice.id]]);
          pending.refreshed.push(pLabel);
        } else {
          pending.added.push(pLabel);
        }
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
      const [savedPic] = await db.query<{ look_id: number; url: string; credit: string | null; width: number; height: number; has_fp: boolean; distance: number | null }>(
        `select r.look_id, r.url, r.credit, r.width, r.height,
                exists(select from fingerprints_models_1 f where f.picture_id = r.id) as has_fp,
                (select f.numbers <=> $2::vector from fingerprints_models_1 f where f.picture_id = r.id) as distance
         from reference_pictures r where r.sha256 = $1`,
        [pic.sha256, pic.vector],
      );
      if (savedPic && (!saved.exact || savedPic.look_id !== saved.exact.id)) {
        report.refused.push(`${pLabel}: This picture is already used by another item.`);
        continue;
      }
      if (savedPic && savedPic.has_fp && (savedPic.width !== pic.width || savedPic.height !== pic.height || (savedPic.distance ?? 1) > 0.001)) {
        report.refused.push(`${pLabel}: Different size or fingerprint for the same picture. Name it in wrongPictures with check first, then add it again.`);
        continue;
      }
      const nextCredit = pic.credit ?? savedPic?.credit ?? null;
      if (savedPic && savedPic.has_fp && savedPic.url === pic.url && savedPic.credit === nextCredit) {
        pending.unchanged.push(pLabel);
        continue;
      }
      if (savedPic && (savedPic.url !== pic.url || savedPic.credit !== nextCredit)) {
        steps.push(
          ["delete from reference_pictures where sha256 = $1 and look_id = $2", [pic.sha256, savedPic.look_id]],
          ["insert into reference_pictures (look_id, url, credit, sha256, width, height) values ($1, $2, $3, $4, $5, $6)", [savedPic.look_id, pic.url, nextCredit, pic.sha256, pic.width, pic.height]],
        );
        pending.refreshed.push(pLabel);
        touchedPicture = true;
      } else {
        if (!savedPic) {
          steps.push([
            "insert into reference_pictures (look_id, url, credit, sha256, width, height) select id, $3, $4, $5, $6, $7 from looks where maker_key = name_key($1) and model_key = name_key($2)",
            [item.look.maker, item.look.model, pic.url, nextCredit, pic.sha256, pic.width, pic.height],
          ]);
        }
        pending.added.push(pLabel);
        touchedPicture = true;
      }
      steps.push([
        "insert into fingerprints_models_1 (picture_id, numbers) select id, $2::vector from reference_pictures where sha256 = $1",
        [pic.sha256, pic.vector],
      ]);
    }

    let addedName = false;
    if (item.name) {
      const nLabel = `${item.label}, name fingerprint`;
      if (saved.savedWords === undefined) {
        steps.push([
          "insert into name_fingerprints_models_1 (look_id, words, numbers) select id, $3, $4::vector from looks where maker_key = name_key($1) and model_key = name_key($2)",
          [item.look.maker, item.look.model, item.name.words, item.name.vector],
        ]);
        pending.added.push(nLabel);
        addedName = true;
      } else if (saved.savedWords !== item.name.words) {
        report.refused.push(`${nLabel}: Other words are saved for this item, and what is saved never changes.`);
      } else {
        const [row] = await db.query<{ distance: number }>("select numbers <=> $2::vector as distance from name_fingerprints_models_1 where look_id = $1", [saved.exact!.id, item.name.vector]);
        if ((row?.distance ?? 1) > 0.001) report.refused.push(`${nLabel}: Other numbers are saved for these words, and what is saved never changes.`);
        else pending.unchanged.push(nLabel);
      }
    }

    if (touchedPicture || addedName) {
      steps.push(["update looks set checked_at = null, twins_checked_at = null where id = (select id from looks where maker_key = name_key($1) and model_key = name_key($2))", [item.look.maker, item.look.model]]);
    }
    if (steps.length > 0 || pending.unchanged.length > 0) await runGuarded(db, saved.state, saved.hash, steps);
    append(report.added, pending.added);
    append(report.refreshed, pending.refreshed);
    append(report.unchanged, pending.unchanged);
    savedItems.push({ look: item.look, label: item.label });

    if (item.twins !== null && item.twins.length > 0) pendingTwins.push({ look: item.look, label: item.label, twins: item.twins, report });
  });
  await saveTwins(db, pendingTwins);
  const report = combine(items); // first, so that the lines about the whole run are never cut
  try {
    append(report.recognition, await recognition(db, savedItems));
  } catch (error) {
    report.recognition.push(`Could not work out what the app could recognise: ${errorText(error)}.`); // what was saved still gets reported
  }
  return report;
}

/** Marks items, versions, prices and twins as checked when the file matches what is saved. Adds nothing. */
export async function checkItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  const items = await forEachItem(db, input, today, async (item, saved, report) => {
    if (!saved.exact) { report.refused.push(`${item.label}: Not found in the database.`); return; }

    const steps: Step[] = [];
    const pending = emptyReport();
    const filePics = new Map(item.pictures.map((p) => [p.sha256, p.url]));
    const toDelete = new Set<string>();
    let picturesValid = item.picturesValid;
    const wellFormed = new Set(item.wrongPictures);
    for (const sha of item.wrongShas) {
      const pLabel = `${item.label}, picture ${sha.slice(0, 8)}`;
      if (item.pictureShas.has(sha)) {
        picturesValid = false;
        report.refused.push(`${pLabel}: Listed in both pictures and wrongPictures.`);
      } else if (!wellFormed.has(sha)) {
        continue; // already refused as malformed
      } else if (!saved.picturesBySha.has(sha)) {
        picturesValid = false;
        report.refused.push(`${pLabel}: Is not saved for this item.`);
      } else if (!item.entriesValid) {
        report.refused.push(`${pLabel}: Not removed, because a picture entry is invalid.`);
      } else {
        toDelete.add(sha);
        pending.removed.push(pLabel);
      }
    }
    if (toDelete.size > 0) {
      steps.push(["delete from reference_pictures where look_id = $1 and sha256 = any($2::text[])", [saved.exact.id, [...toDelete]]]);
    }

    // The look is confirmed only with exactly the saved words. A checked look needs none in the file.
    const wordsMatch = item.nameValid && (item.name ? item.name.words === saved.savedWords : saved.savedWords === undefined || !!saved.exact.checked_at);
    if (!picturesValid) {
      report.refused.push(`${item.label}, pictures: Some picture entries are invalid or contradictory.`);
    } else if (!wordsMatch) {
      report.refused.push(`${item.label}, words: The words in the file are not the saved ones.`);
    } else if (saved.exact.checked_at && !item.hasPictures) {
      pending.unchanged.push(item.label);
    } else {
      const remaining = [...saved.picturesBySha.values()].filter((p) => !toDelete.has(p.sha256));
      const picturesMatch = remaining.length === filePics.size && remaining.every((pic) => filePics.get(pic.sha256) === pic.url);
      if (!picturesMatch) report.refused.push(`${item.label}, pictures: Saved pictures do not match the file.`);
      else if (saved.exact.checked_at) pending.unchanged.push(item.label);
      else { steps.push(["update looks set checked_at = now() where id = $1", [saved.exact.id]]); pending.checked.push(item.label); }
    }

    const seenKeys = new Set<string>();
    for (const version of item.versions) {
      const vKey = await versionKeyOf(db, version.json);
      if (seenKeys.has(vKey)) { report.refused.push(`${version.label}: Appears twice in this item.`); continue; }
      seenKeys.add(vKey);
      const existingVersion = saved.versionsByKey.get(vKey);
      if (!existingVersion) { report.refused.push(`${version.label}: Not found in the database.`); continue; }
      if (existingVersion.checked_at) pending.unchanged.push(version.label);
      else { steps.push(["update versions set checked_at = now() where id = $1", [existingVersion.id]]); pending.checked.push(version.label); }
      for (const price of version.prices) {
        const pLabel = `${version.label}, ${price.condition} price`;
        const savedPrice = saved.pricesByKey.get(`${existingVersion.id}:${price.condition}`);
        if (!savedPrice) report.refused.push(`${pLabel}: Not found in the database.`);
        else if (!samePrice(savedPrice, price)) report.refused.push(`${pLabel}: Saved price has different facts.`);
        else if (savedPrice.checked_at) pending.unchanged.push(pLabel);
        else { steps.push(["update prices set checked_at = now() where id = $1", [savedPrice.id]]); pending.checked.push(pLabel); }
      }
    }

    if (item.twins !== null) {
      const tLabel = `${item.label}, twins check`;
      if (!item.twinsValid) report.refused.push(`${tLabel}: Some twin entries are invalid.`);
      else {
        const wantedLookIds = new Set<number>();
        const wantedOutside = new Map<string, string>();
        const unlinked: string[] = [];
        for (const twin of item.twins) {
          const found = await findLook(db, twin.maker, twin.model);
          if (found) wantedLookIds.add(found.id);
          else {
            const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
            if (twin.sourceUrl) wantedOutside.set(`${maker_key}\0${model_key}`, twin.sourceUrl);
            else unlinked.push(lookLabel(twin.maker, twin.model));
          }
        }
        const lookMatch = saved.lookTwinIds.size === wantedLookIds.size && [...saved.lookTwinIds].every((id) => wantedLookIds.has(id));
        const outsideMatch = saved.outsideTwins.size === wantedOutside.size &&
          [...saved.outsideTwins.entries()].every(([key, url]) => wantedOutside.get(key) === url);
        if (unlinked.length > 0) append(report.refused, unlinked.map((name) => `${tLabel}: The link of ${name} is missing.`));
        else if (!lookMatch || !outsideMatch) report.refused.push(`${tLabel}: Twins in file do not match the twins saved in the database.`);
        else if (saved.exact.twins_checked_at) pending.unchanged.push(tLabel);
        else { steps.push(["update looks set twins_checked_at = now() where id = $1", [saved.exact.id]]); pending.checked.push(tLabel); }
      }
    }

    if (steps.length > 0 || pending.unchanged.length > 0) await runGuarded(db, saved.state, saved.hash, steps);
    append(report.checked, pending.checked);
    append(report.unchanged, pending.unchanged);
    append(report.removed, pending.removed);
    if (saved.savedWords === undefined) report.recognition.push(`${item.label}: The app cannot recognise it yet: no name fingerprint.`);
  });
  return combine(items);
}

export function formatReport(report: Report): string {
  const sections: [string, string[]][] = [
    ["Added", report.added], ["Refreshed", report.refreshed], ["Checked", report.checked],
    ["Unchanged", report.unchanged], ["Removed", report.removed], ["Refused", report.refused], ["Recognition", report.recognition],
  ];
  return sections
    .filter(([, entries]) => entries.length > 0)
    .map(([title, entries]) => `${title} (${entries.length}):\n${entries.map((entry) => `  - ${withoutAddress(entry)}`).join("\n")}`)
    .join("\n\n");
}
