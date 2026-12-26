import { z } from "zod";
import { withoutAddress, type Step, type WritingDb } from "../db/client.ts";
import { storedFingerprint } from "./fingerprint.ts";
import { credit, label as catalogueLabel } from "./names.ts";
import { categories, lookInput, priceInput, versionInput, webLink, type LookInput, type PriceInput, type VersionDetails } from "./types.ts";

export type Report = { added: string[]; refreshed: string[]; checked: string[]; unchanged: string[]; removed: string[]; refused: string[]; recognition: string[] };

type ParsedVersion = { label: string; details: VersionDetails; json: string; prices: PriceInput[]; wrong: boolean };
type ParsedPicture = { url: string; credit?: string; sha256: string; width: number; height: number; vector: string };
type ParsedName = { words: string; vector: string };
type ParsedTwin = { maker: string; model: string; sourceUrl?: string; linkWrong?: boolean };
type ParsedItem = {
  label: string; look: LookInput; different: string[]; versions: ParsedVersion[];
  pictures: ParsedPicture[]; hasPictures: boolean; twins: ParsedTwin[] | null; wrongPictures: string[]; name: ParsedName | null;
};
type ExistingLook = { id: number; category: string; maker: string; model: string; checked_at: string | null; twins_checked_at: string | null };
type ExistingVersion = { id: number; details: VersionDetails; details_key: string; checked_at: string | null };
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
  outsideTwins: Map<string, ParsedTwin & { sourceUrl: string }>;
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
/** Whether a line is this name, or this name and a comma and more, however it is spaced or capitalised. "S24+" and "S24 Ultra" are not "S24". */
const beginsWith = (line: string, name: string) => normName(line) === normName(name) || normName(line).startsWith(`${normName(name)},`);
const errorText = (error: unknown) => withoutAddress(error instanceof Error ? error.message : "Database error");
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "must be a 64-character lowercase hex sha256");

const STATE_SQL = `
  select md5(jsonb_build_object(
    'similar', coalesce((select jsonb_agg(jsonb_build_array(
        l.id, l.category, l.maker, l.model,
        case when l.maker_key = name_key($1) and l.model_key = name_key($2) then l.checked_at end,
        case when l.maker_key = name_key($1) and l.model_key = name_key($2) then l.twins_checked_at end
      ) order by l.id)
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

/** Runs the steps only if nothing the decisions rest on has changed since each \`hash\` was read. */
async function runGuarded(db: WritingDb, checks: { state: unknown[]; hash: string }[], steps: Step[]) {
  try {
    await db.together([
      ["select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]],
      ...checks.map(({ state, hash }): Step => [`select 1 / count(*) as ok from (${STATE_SQL}) s where s.hash = $5`, [...state, hash]]),
      ...steps,
    ]);
  } catch (error) {
    if (isStaleError(error)) throw new Error(STALE_MSG);
    throw error;
  }
}

/** Everything that is wrong, each with the name of its field. No entry has more fields than this, only a list in one can. */
const SHOWN_ISSUES = 40;
function issues(error: z.ZodError): string {
  const lines = error.issues.slice(0, SHOWN_ISSUES).map(({ path, message }) => (path.length ? `${path.join(".")} ${message}` : message));
  if (error.issues.length > SHOWN_ISSUES) lines.push(`and ${error.issues.length - SHOWN_ISSUES} more`);
  return withoutAddress(lines.join(", ") || "is not valid");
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
const wordsInput = catalogueLabel(200, 40);

function rawName(raw: unknown, index: number): string {
  if (typeof raw === "object" && raw !== null) {
    const { maker, model } = raw as { maker?: unknown; model?: unknown };
    const text = `${typeof maker === "string" ? maker : ""} ${typeof model === "string" ? model : ""}`.trim();
    if (text) return withoutAddress(text);
  }
  return `Item ${index + 1}`;
}

/** Enough to find a picture in the file again. */
const pictureName = (sha256: string) => `picture ${sha256.slice(0, 8)}`;

/** Fingerprints count as the same up to this cosine distance. */
const SAME_PRINT = 0.001;

/** The saved picture with this sha256, and how far its numbers are from those in the file. */
async function findPicture(db: WritingDb, pic: ParsedPicture) {
  const [found] = await db.query<{ look_id: number; url: string; credit: string | null; width: number; height: number; has_fp: boolean; distance: number | null }>(
    `select r.look_id, r.url, r.credit, r.width, r.height,
            exists(select from fingerprints_models_1 f where f.picture_id = r.id) as has_fp,
            (select f.numbers <=> $2::vector from fingerprints_models_1 f where f.picture_id = r.id) as distance
     from reference_pictures r where r.sha256 = $1`,
    [pic.sha256, pic.vector],
  );
  return found;
}
type FoundPicture = NonNullable<Awaited<ReturnType<typeof findPicture>>>;

/** How far the saved numbers of the words are from those in the file. */
async function nameDistance(db: WritingDb, lookId: number, name: ParsedName): Promise<number> {
  const [row] = await db.query<{ distance: number }>("select numbers <=> $2::vector as distance from name_fingerprints_models_1 where look_id = $1", [lookId, name.vector]);
  return row?.distance ?? 1;
}

/** What the file says differently about a saved picture. */
function pictureDifferences(saved: FoundPicture, pic: ParsedPicture): string[] {
  const differences: [string, boolean][] = [
    ["url", saved.url !== pic.url], ["credit", saved.credit !== (pic.credit ?? null)],
    ["width", saved.width !== pic.width], ["height", saved.height !== pic.height],
    ["fingerprint", saved.distance === null || saved.distance > SAME_PRINT],
  ];
  return differences.filter(([, differs]) => differs).map(([field]) => field);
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

/** What is wrong with these numbers, if anything. The length is checked before any entry, so a huge list costs nothing. */
function printProblem(numbers: unknown): string | undefined {
  if (!Array.isArray(numbers) || numbers.length !== 512) return "must be a list of 512 numbers";
  try {
    storedFingerprint(numbers);
  } catch (error) {
    return errorText(error);
  }
}

const isCategoryPriceRange = (issue: z.core.$ZodIssue) =>
  issue.path.length === 1 && issue.path[0] === "lowCents" && issue.message.startsWith("is not sensible for a ");

/** Collects every issue on a price, keeping only whole-price rule problems that hold for every candidate value of unreadable fields. */
function parsePriceWithAllIssues(
  parsePrice: ReturnType<typeof priceInput>,
  rawPrice: unknown,
  category: keyof typeof categories,
  today: string,
  knownCategory: boolean,
): { data?: PriceInput; error?: z.ZodError } {
  const pRes = parsePrice.safeParse(rawPrice);
  if (pRes.success) return { data: pRes.data };
  const allIssues = [...pRes.error.issues];
  if (typeof rawPrice === "object" && rawPrice !== null && !Array.isArray(rawPrice)) {
    const badFields = new Set(pRes.error.issues.map((i) => i.path[0]).filter((k): k is string => typeof k === "string"));
    const base: Record<string, unknown> = { ...(rawPrice as Record<string, unknown>) };
    for (const issue of pRes.error.issues) {
      if (issue.code === "unrecognized_keys") for (const key of issue.keys) delete base[key];
    }
    if (badFields.has("sourceCredit")) delete base.sourceCredit;
    if (badFields.has("currency")) base.currency = "USD";
    if (badFields.has("sourceName")) base.sourceName = "Source";
    const [least, most] = categories[category].dollars;
    const leastCents = least * 100;
    const mostCents = most * 100;
    const positiveInt = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0;
    const candidates: Record<string, unknown[]> = {
      condition: ["new", "used"],
      basis: ["retail", "listings", "guides"],
      evidenceCount: [1, 2, 5, 1000],
      sourceUrl: ["https://site-a.example/", "https://site-b.example/", "https://api.auto.dev/"],
      moreSourceUrls: [[], ["https://site-c.example/", "https://site-d.example/"]],
      provider: ["web", "auto.dev"],
      lowCents: [...new Set([leastCents, mostCents, ...(positiveInt(base.highCents) ? [base.highCents] : [])])],
      highCents: [...new Set([leastCents, mostCents, ...(positiveInt(base.lowCents) ? [base.lowCents] : [])])],
      pricedOn: [today],
    };
    const varying = Object.keys(candidates).filter((field) => badFields.has(field));
    const issueKey = (issue: z.core.$ZodIssue) => `${issue.path.join(".")}\0${issue.message}`;
    let common: Map<string, z.core.$ZodIssue> | undefined;
    const attempt: Record<string, unknown> = { ...base };
    const walk = (i: number) => {
      if (common?.size === 0) return;
      if (i === varying.length) {
        const res = parsePrice.safeParse(attempt);
        const found = res.success ? [] : res.error.issues.filter((issue) => knownCategory || !isCategoryPriceRange(issue));
        if (!common) {
          common = new Map(found.map((issue) => [issueKey(issue), issue]));
        } else {
          const keys = new Set(found.map(issueKey));
          for (const key of common.keys()) if (!keys.has(key)) common.delete(key);
        }
        return;
      }
      const field = varying[i]!;
      for (const value of candidates[field]!) {
        attempt[field] = value;
        walk(i + 1);
        if (common?.size === 0) return;
      }
    };
    walk(0);
    if (common) {
      const seen = new Set(allIssues.map(issueKey));
      for (const [key, issue] of common) {
        if (!seen.has(key)) {
          allIssues.push(issue);
          seen.add(key);
        }
      }
    }
  }
  const filtered = knownCategory ? allIssues : allIssues.filter((issue) => !isCategoryPriceRange(issue));
  return { error: new z.ZodError(filtered) };
}

/**
 * Reads and validates one item using the shared catalogue rules, and lists everything that is wrong with it. Without
 * `item` it has no usable name or category, and `whole` says why.
 */
function readItem(raw: unknown, index: number, today: string): { item?: ParsedItem; whole?: string; refused: string[] } {
  const fallback = rawName(raw, index);
  const refused: string[] = [];
  const shape = itemShape.safeParse(raw);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { whole: `${fallback}: ${issues(shape.error!)}.`, refused };
  }
  const obj = raw as Record<string, unknown>;
  const data = {
    category: obj.category,
    maker: obj.maker,
    model: obj.model,
    different: Array.isArray(obj.different) ? obj.different : undefined,
    twins: obj.twins === null ? null : Array.isArray(obj.twins) ? obj.twins : null,
    versions: Array.isArray(obj.versions) ? obj.versions : [],
    pictures: Array.isArray(obj.pictures) ? obj.pictures : undefined,
    wrongPictures: Array.isArray(obj.wrongPictures) ? obj.wrongPictures : undefined,
    words: obj.words,
    nameFingerprint: obj.nameFingerprint,
  };
  const lookRes = lookInput.safeParse({ category: data.category, maker: data.maker, model: data.model });
  const known = lookInput.shape.category.safeParse(data.category);
  // Without a known category there are no rules for the details and for how much it may cost. Everything else is still looked at.
  const category = known.success ? known.data : "other";
  const label = lookRes.success ? lookLabel(lookRes.data.maker, lookRes.data.model) : fallback;
  const whole = shape.success ? undefined : `${label}: ${issues(shape.error)}.`;
  const parseVersion = versionInput(category);
  const parsePrice = priceInput(category, today);

  const versions: ParsedVersion[] = [];
  for (const [index, rawVersion] of data.versions.entries()) {
    const vShape = versionShape.safeParse(rawVersion);
    if (!vShape.success) refused.push(`${label}, version ${index + 1} of the file: ${issues(vShape.error)}.`);
    const vObj = typeof rawVersion === "object" && rawVersion !== null && !Array.isArray(rawVersion)
      ? (rawVersion as Record<string, unknown>) : undefined;
    const rawDetails = vShape.success
      ? vShape.data.details
      : vObj && typeof vObj.details === "object" && vObj.details !== null && !Array.isArray(vObj.details)
        ? vObj.details : undefined;
    const detailsRes = rawDetails !== undefined && known.success ? parseVersion.safeParse(rawDetails) : undefined;
    if (detailsRes?.success === false) refused.push(`${label}, version ${index + 1} of the file: ${issues(detailsRes.error)}.`);
    const details: VersionDetails = detailsRes?.success ? detailsRes.data : {};
    const parts = Object.values(details);
    const vLabel = `${label}, ${detailsRes?.success ? (parts.length ? parts.join(" ") : "unknown version") : `version ${index + 1} of the file`}`;
    const prices: PriceInput[] = [];
    const seen = new Set<string>();
    const rawPrices = vObj?.prices; // also of a version that is wrong itself
    for (const rawPrice of Array.isArray(rawPrices) ? rawPrices : []) {
      const pRes = parsePriceWithAllIssues(parsePrice, rawPrice, category, today, known.success);
      if (pRes.error) {
        if (pRes.error.issues.length > 0) refused.push(`${vLabel}, price: ${issues(pRes.error)}.`);
        continue;
      }
      if (seen.has(pRes.data!.condition)) { refused.push(`${vLabel}, ${pRes.data!.condition} price: Appears twice in this item.`); continue; }
      seen.add(pRes.data!.condition);
      prices.push(pRes.data!);
    }
    versions.push({ label: vLabel, details, json: JSON.stringify(details), prices, wrong: !detailsRes?.success });
  }

  const pictures: ParsedPicture[] = [];
  const seenShas = new Set<string>();
  for (const [index, rawPic] of (data.pictures ?? []).entries()) {
    const pShape = pictureShape.safeParse(rawPic);
    if (!pShape.success) {
      const sha = sha256Schema.safeParse((rawPic as { sha256?: unknown } | null)?.sha256);
      const pLabel = `${label}, ${sha.success ? pictureName(sha.data) : `picture ${index + 1} of the file`}`;
      refused.push(`${pLabel}: ${issues(pShape.error)}.`);
      const { fingerprint } = (rawPic ?? {}) as { fingerprint?: unknown };
      const problem = printProblem(fingerprint);
      if (problem && !pShape.error.issues.some(({ path }) => path[0] === "fingerprint")) refused.push(`${pLabel}: fingerprint ${problem}.`);
      continue;
    }
    const { fingerprint, credit: from, ...picture } = pShape.data;
    const pLabel = `${label}, ${pictureName(picture.sha256)}`;
    if (seenShas.has(picture.sha256)) { refused.push(`${pLabel}: Appears twice in this item.`); continue; }
    seenShas.add(picture.sha256);
    try {
      pictures.push({ ...picture, ...(from !== undefined ? { credit: from } : {}), vector: storedFingerprint(fingerprint) });
    } catch (error) {
      refused.push(`${pLabel}: fingerprint ${errorText(error)}.`);
    }
  }

  let twins: ParsedTwin[] | null = null;
  if (data.twins !== null) {
    twins = [];
    for (const rawTwin of data.twins) {
      const tShape = twinShape.safeParse(rawTwin);
      const tObj = typeof rawTwin === "object" && rawTwin !== null && !Array.isArray(rawTwin)
        ? (rawTwin as Record<string, unknown>) : undefined;
      if (!tShape.success) refused.push(`${label}, twin: ${issues(tShape.error)}.`);
      if (!tObj) continue;
      const tName = lookInput.safeParse({ category, maker: tObj.maker, model: tObj.model });
      if (!tName.success) { refused.push(`${label}, twin: ${issues(tName.error)}.`); continue; }
      const link = webLink.safeParse(tObj.sourceUrl);
      const linkWrong = tObj.sourceUrl !== undefined && !link.success;
      twins.push({
        maker: tName.data.maker,
        model: tName.data.model,
        ...(link.success ? { sourceUrl: link.data } : {}),
        ...(linkWrong ? { linkWrong: true } : {}),
      });
    }
  }

  const different: string[] = [];
  for (const entry of data.different ?? []) {
    const res = z.string().min(1).safeParse(entry);
    if (!res.success) refused.push(`${label}, different: ${issues(res.error)}.`);
    else different.push(res.data);
  }

  const wrongPictures: string[] = [];
  for (const entry of data.wrongPictures ?? []) {
    const res = sha256Schema.safeParse(entry);
    if (!res.success) refused.push(`${label}, wrongPictures: ${issues(res.error)}.`);
    else if (wrongPictures.includes(res.data)) refused.push(`${label}, ${pictureName(res.data)}: Appears twice in wrongPictures.`);
    else if (seenShas.has(res.data)) refused.push(`${label}, ${pictureName(res.data)}: Listed in both pictures and wrongPictures.`);
    else wrongPictures.push(res.data);
  }

  let name: ParsedName | null = null;
  const { words, nameFingerprint } = data;
  if (words !== undefined || nameFingerprint !== undefined) {
    const nLabel = `${label}, name fingerprint`;
    const line = wordsInput.safeParse(words);
    const problem = printProblem(nameFingerprint);
    if (words === undefined || nameFingerprint === undefined) refused.push(`${nLabel}: words and nameFingerprint go together.`);
    if (words !== undefined && !line.success) refused.push(`${nLabel}: words ${issues(line.error)}.`);
    if (line.success && lookRes.success && !beginsWith(line.data, label)) refused.push(`${nLabel}: words must be "${label}", or begin with it and a comma.`);
    if (nameFingerprint !== undefined && problem) refused.push(`${nLabel}: nameFingerprint ${problem}.`);
    if (line.success && !problem) name = { words: line.data, vector: storedFingerprint(nameFingerprint as number[]) };
  }

  if (!lookRes.success) {
    if (whole) { refused.push(`${fallback}: ${issues(lookRes.error)}.`); return { whole, refused }; }
    return { whole: `${fallback}: ${issues(lookRes.error)}.`, refused };
  }
  return { ...(whole ? { whole } : {}), refused, item: { name, label, look: lookRes.data, different, versions, pictures, hasPictures: data.pictures !== undefined, twins, wrongPictures } };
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
  const versions = await db.query<ExistingVersion>("select id, details, details_key, checked_at from versions where look_id = $1", [exact.id]);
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
  const outsideRows = await db.query<{ maker_key: string; model_key: string; maker: string; model: string; source_url: string }>(
    "select maker_key, model_key, maker, model, source_url from outside_twins where look_id = $1",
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
    outsideTwins: new Map(outsideRows.map((r) => [`${r.maker_key}\0${r.model_key}`, { maker: r.maker, model: r.model, sourceUrl: r.source_url }])),
  };
}

const findLook = async (db: WritingDb, maker: string, model: string) =>
  (await db.query<{ id: number; maker: string; model: string }>("select id, maker, model from looks where maker_key = name_key($1) and model_key = name_key($2)", [maker, model]))[0];
const versionKeyOf = async (db: WritingDb, json: string) =>
  (await db.query<{ key: string }>("select version_key($1::text::jsonb) as key", [json]))[0]!.key;
const nameKeysOf = async (db: WritingDb, maker: string, model: string) =>
  (await db.query<{ maker_key: string; model_key: string }>("select name_key($1) as maker_key, name_key($2) as model_key", [maker, model]))[0]!;

/** What stands twice in one item, however it is spelled, and an item that is its own twin. */
async function repeats(db: WritingDb, { label, look, versions, twins }: ParsedItem): Promise<string[]> {
  const refused: string[] = [];
  const seen = new Set<string>();
  for (const version of versions) {
    if (version.wrong) continue; // it has its own line already
    const key = await versionKeyOf(db, version.json);
    if (seen.has(key)) refused.push(`${version.label}: Appears twice in this item.`);
    seen.add(key);
  }
  const own = await nameKeyOf(db, look.maker, look.model);
  const names = new Set<string>();
  for (const twin of twins ?? []) {
    const key = await nameKeyOf(db, twin.maker, twin.model);
    if (key === own) refused.push(`${label}, twin ${lookLabel(twin.maker, twin.model)}: An item cannot be its own twin.`);
    else if (names.has(key)) refused.push(`${label}, twin ${lookLabel(twin.maker, twin.model)}: Appears twice in this item.`);
    names.add(key);
  }
  return refused;
}

/** A spread into push() passes every entry as an argument, and a long list ends the run. */
function append(target: string[], entries: Iterable<string>) {
  for (const entry of entries) target.push(entry);
}

/** `whole` holds what concerns the item as a whole, such as a failed save. It comes first and is never cut. */
type ItemReport = { label: string; report: Report; whole: string[] };

/** One report from those of the items, with a very long list of refusals cut short. */
function combine(items: ItemReport[]): Report {
  const all = emptyReport();
  for (const { label, report, whole } of items) {
    for (const part of ["added", "refreshed", "checked", "unchanged", "removed", "recognition"] as const) append(all[part], report[part]);
    append(all.refused, whole);
    append(all.refused, report.refused.slice(0, SHOWN_REFUSALS));
    const more = report.refused.length - SHOWN_REFUSALS;
    if (more > 0) all.refused.push(`${label}: And ${more} more refusals.`);
  }
  return all;
}

const NOTHING = "Nothing about this item was changed. Correct what is listed here and run the file again.";

/** Shared loop for addItems and checkItems: validates each item, loads saved state, isolates failures. */
async function forEachItem(
  db: WritingDb,
  input: unknown,
  today: string,
  work: (item: ParsedItem, saved: SavedState, own: ItemReport) => Promise<void>,
  reads = Array.isArray(input) ? input.map((raw, index) => readItem(raw, index, today)) : [],
): Promise<ItemReport[]> {
  if (!Array.isArray(input)) {
    return [{ label: "File", report: emptyReport(), whole: ["File: Expected a list of items."] }];
  }
  const items: ItemReport[] = [];
  for (const [index, raw] of input.entries()) {
    const own: ItemReport = { label: `Item ${index + 1}`, report: emptyReport(), whole: [] };
    const { report, whole } = own;
    items.push(own);
    try {
      own.label = rawName(raw, index);
      const read = reads[index]!;
      if (read.whole) whole.push(read.whole);
      append(report.refused, read.refused);
      if (!read.item) {
        if (whole.length === 0) whole.push(`${own.label}: ${NOTHING}`);
        continue;
      }
      own.label = read.item.label;
      append(report.refused, await repeats(db, read.item));
      const shas = read.item.pictures.map((p) => p.sha256);
      const saved = await loadSaved(db, read.item.look, shas, read.item.twins ?? []);
      if (saved.exact && saved.exact.category !== read.item.look.category) {
        whole.push(`${read.item.label}: Saved under category ${saved.exact.category}, not ${read.item.look.category}.`);
      }
      await work(read.item, saved, own);
    } catch (error) {
      whole.push(`${own.label}: ${errorText(error)}${isStaleError(error) || (error instanceof Error && error.message === STALE_MSG) ? "" : "."}`);
    }
  }
  return items;
}

/**
 * The only way to change an item. One wrong part refuses the whole item, so no odd mix of old and new can be saved,
 * confirmed or removed. False when nothing was changed.
 */
async function change(db: WritingDb, saved: SavedState, steps: Step[], pending: Report, { label, report, whole }: ItemReport): Promise<boolean> {
  if (whole.length > 0) return false;
  if (report.refused.length > 0) { whole.push(`${label}: ${NOTHING}`); return false; }
  await runGuarded(db, [{ state: saved.state, hash: saved.hash }], steps);
  for (const part of ["added", "refreshed", "checked", "unchanged", "removed"] as const) append(report[part], pending[part]);
  return true;
}

type PendingTwins = { look: LookInput; label: string; twins: ParsedTwin[]; own: ItemReport };

/** Saves twins after all items of the file in three steps: plan, close refusals, save each connected group in one transaction. */
async function saveTwins(db: WritingDb, pending: PendingTwins[]) {
  type TwinAction =
    | { kind: "look"; twinId: number; pair: [number, number]; twinMaker: string; twinModel: string; tLabel: string; exists: boolean }
    | { kind: "outside"; makerKey: string; modelKey: string; maker: string; model: string; sourceUrl: string; tLabel: string; exists: boolean };
  type TwinPlan = {
    entry: PendingTwins;
    state: unknown[];
    hash: string;
    ownKey?: string;
    savedLookId?: number;
    twinKeys: { key: string; label: string; refused: boolean }[];
    actions: TwinAction[];
    refused: string[];
    failed?: string;
  };
  const forget = "delete from outside_twins where look_id = $1 and maker_key = name_key($2) and model_key = name_key($3)";

  // 1. Plan every pending entry without saving anything yet.
  const plans: TwinPlan[] = [];
  for (const entry of pending) {
    const { look, label, twins } = entry;
    const plan: TwinPlan = { entry, state: [], hash: "", twinKeys: [], actions: [], refused: [] };
    plans.push(plan);
    try {
      const state = stateParams(look.maker, look.model, [], twins);
      plan.state = state;
      const [snap] = await db.query<{ hash: string }>(STATE_SQL, state);
      plan.hash = snap!.hash;
      plan.ownKey = await nameKeyOf(db, look.maker, look.model);
      const savedLook = await findLook(db, look.maker, look.model);
      if (!savedLook) throw new Error("Item is not saved");
      plan.savedLookId = savedLook.id;
      for (const twin of twins) {
        const name = lookLabel(twin.maker, twin.model);
        const tLabel = `${label}, twin ${name}`;
        plan.twinKeys.push({ key: await nameKeyOf(db, twin.maker, twin.model), label: name, refused: false });
        const savedTwin = await findLook(db, twin.maker, twin.model);
        if (savedTwin?.id === savedLook.id) plan.refused.push(`${tLabel}: An item cannot be its own twin.`);
        else if (savedTwin) {
          const pair = [savedLook.id, savedTwin.id].sort((a, b) => a - b) as [number, number];
          const exists = (await db.query("select 1 from look_twins where look_id = $1 and twin_id = $2", pair)).length > 0;
          plan.actions.push({ kind: "look", twinId: savedTwin.id, pair, twinMaker: twin.maker, twinModel: twin.model, tLabel, exists });
        } else if (!twin.sourceUrl) {
          if (!twin.linkWrong) plan.refused.push(`${tLabel}: An outside twin needs a source link.`);
        } else {
          const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
          const [existing] = await db.query<{ source_url: string }>(
            "select source_url from outside_twins where look_id = $1 and maker_key = $2 and model_key = $3",
            [savedLook.id, maker_key, model_key],
          );
          if (existing && existing.source_url !== twin.sourceUrl) plan.refused.push(`${tLabel}: Saved outside twin has a different source link.`);
          else plan.actions.push({ kind: "outside", makerKey: maker_key, modelKey: model_key, maker: twin.maker, model: twin.model, sourceUrl: twin.sourceUrl, tLabel, exists: !!existing });
        }
      }
    } catch (error) {
      if (!plan.ownKey) {
        try { plan.ownKey = await nameKeyOf(db, look.maker, look.model); } catch { /* database may be gone */ }
      }
      plan.failed = `${label}, twins: ${errorText(error)}${error instanceof Error && error.message === STALE_MSG ? "" : "."}`;
    }
  }

  // Two entries of the same item with different links for one outside twin are refused.
  const outsideLinks = new Map<string, Set<string>>();
  for (const plan of plans) {
    if (plan.failed !== undefined || plan.savedLookId === undefined) continue;
    for (const action of plan.actions) {
      if (action.kind !== "outside") continue;
      const key = `${plan.savedLookId}\0${action.makerKey}\0${action.modelKey}`;
      const urls = outsideLinks.get(key) ?? new Set<string>();
      urls.add(action.sourceUrl);
      outsideLinks.set(key, urls);
    }
  }
  for (const plan of plans) {
    if (plan.failed !== undefined || plan.savedLookId === undefined) continue;
    for (const action of plan.actions) {
      if (action.kind !== "outside") continue;
      const key = `${plan.savedLookId}\0${action.makerKey}\0${action.modelKey}`;
      if ((outsideLinks.get(key)?.size ?? 0) > 1) {
        plan.refused.push(`${action.tLabel}: Saved outside twin has a different source link.`);
      }
    }
  }

  // 2. Close: an entry that names a refused pending entry is refused too, until nothing changes.
  const isRefused = (plan: TwinPlan) => plan.failed !== undefined || plan.refused.length > 0;
  const badKeys = new Set<string>();
  for (const plan of plans) {
    if (isRefused(plan) && plan.ownKey) badKeys.add(plan.ownKey);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const plan of plans) {
      for (const twin of plan.twinKeys) {
        if (twin.refused || !badKeys.has(twin.key)) continue;
        twin.refused = true;
        plan.refused.push(`${plan.entry.label}, twin ${twin.label}: Its own twins are refused, so this pair is not saved.`);
        if (plan.ownKey && !badKeys.has(plan.ownKey)) {
          badKeys.add(plan.ownKey);
          changed = true;
        }
      }
    }
  }
  for (const plan of plans) {
    if (!isRefused(plan)) continue;
    if (plan.failed !== undefined) plan.entry.own.whole.push(plan.failed);
    if (plan.refused.length > 0) {
      plan.entry.own.whole.push(`${plan.entry.label}: None of its twins were saved. Correct what is listed here and run the file again.`);
      append(plan.entry.own.report.refused, plan.refused);
    }
    await forgetTwinsCheck(db, plan.entry.look, plan.entry.twins).catch(() => {});
  }

  // 3. Save: group the remaining entries that name each other (directly or through others) into one transaction per group.
  const live = plans.filter((plan) => !isRefused(plan));
  const byKey = new Map<string, TwinPlan[]>();
  for (const plan of live) {
    if (!plan.ownKey) continue;
    const list = byKey.get(plan.ownKey) ?? [];
    list.push(plan);
    byKey.set(plan.ownKey, list);
  }
  const adj = new Map<TwinPlan, Set<TwinPlan>>(live.map((p) => [p, new Set()]));
  const link = (a: TwinPlan, b: TwinPlan) => {
    if (a === b) return;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const plan of live) {
    if (plan.ownKey) {
      for (const peer of byKey.get(plan.ownKey) ?? []) link(plan, peer);
    }
    for (const twin of plan.twinKeys) {
      for (const peer of byKey.get(twin.key) ?? []) link(plan, peer);
    }
  }
  const visited = new Set<TwinPlan>();
  for (const start of live) {
    if (visited.has(start)) continue;
    const component = new Set<TwinPlan>();
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const current = queue.shift()!;
      component.add(current);
      for (const next of adj.get(current)!) {
        if (!visited.has(next)) { visited.add(next); queue.push(next); }
      }
    }
    const group = live.filter((plan) => component.has(plan));
    const checks = group.map((plan) => ({ state: plan.state, hash: plan.hash }));
    const steps: Step[] = [];
    const addedByPlan: string[][] = group.map(() => []);
    const unchangedByPlan: string[][] = group.map(() => []);
    const plannedPairs = new Set<string>();
    const plannedOutside = new Set<string>();
    for (const [idx, plan] of group.entries()) {
      for (const action of plan.actions) {
        if (action.kind === "look") {
          const pairKey = `${action.pair[0]}:${action.pair[1]}`;
          if (action.exists || plannedPairs.has(pairKey)) {
            unchangedByPlan[idx]!.push(action.tLabel);
          } else {
            plannedPairs.add(pairKey);
            steps.push(
              ["insert into look_twins (look_id, twin_id) values ($1, $2) on conflict do nothing", action.pair],
              ["update looks set twins_checked_at = null where id in ($1, $2)", action.pair],
            );
            addedByPlan[idx]!.push(action.tLabel);
          }
          steps.push(
            [forget, [plan.savedLookId!, action.twinMaker, action.twinModel]],
            [forget, [action.twinId, plan.entry.look.maker, plan.entry.look.model]],
          );
        } else {
          const outKey = `${plan.savedLookId!}\0${action.makerKey}\0${action.modelKey}`;
          if (action.exists || plannedOutside.has(outKey)) {
            unchangedByPlan[idx]!.push(action.tLabel);
          } else {
            plannedOutside.add(outKey);
            steps.push(
              ["insert into outside_twins (look_id, maker, model, source_url) values ($1, $2, $3, $4)", [plan.savedLookId!, action.maker, action.model, action.sourceUrl]],
              ["update looks set twins_checked_at = null where id = $1", [plan.savedLookId!]],
            );
            addedByPlan[idx]!.push(action.tLabel);
          }
        }
      }
    }
    try {
      await runGuarded(db, checks, steps);
      for (const [idx, plan] of group.entries()) {
        append(plan.entry.own.report.added, addedByPlan[idx]!);
        append(plan.entry.own.report.unchanged, unchangedByPlan[idx]!);
      }
    } catch (error) {
      const msg = `${errorText(error)}${error instanceof Error && error.message === STALE_MSG ? "" : "."}`;
      for (const plan of group) {
        plan.entry.own.whole.push(`${plan.entry.label}, twins: ${msg}`);
        await forgetTwinsCheck(db, plan.entry.look, plan.entry.twins).catch(() => {});
      }
    }
  }
}

/** Twins that are not saved leave a gap. So neither side counts as "looks like nothing else", whoever checked it meanwhile. */
async function forgetTwinsCheck(db: WritingDb, look: LookInput, twins: ParsedTwin[]) {
  if (twins.length === 0) return;
  const sql = `
    update looks l
    set twins_checked_at = null
    where l.twins_checked_at is not null
      and (
        (l.maker_key = name_key($1) and l.model_key = name_key($2))
        or (l.maker_key = name_key($3) and l.model_key = name_key($4))
      )
      and not exists (
        select 1
        from looks me
        join looks other on other.maker_key = name_key($3) and other.model_key = name_key($4)
        join look_twins t on t.look_id = least(me.id, other.id) and t.twin_id = greatest(me.id, other.id)
        where me.maker_key = name_key($1) and me.model_key = name_key($2)
          and me.id <> other.id
      )
      and not (
        not exists (select 1 from looks other where other.maker_key = name_key($3) and other.model_key = name_key($4))
        and $5::text is not null
        and exists (
          select 1
          from looks me
          join outside_twins o on o.look_id = me.id
          where me.maker_key = name_key($1) and me.model_key = name_key($2)
            and o.maker_key = name_key($3) and o.model_key = name_key($4)
            and o.source_url = $5
        )
      )
  `;
  await db.together([
    ["select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]],
    ...twins.map((twin): Step => [sql, [look.maker, look.model, twin.maker, twin.model, twin.sourceUrl ?? null]]),
  ]);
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

type FileNames = { all: Set<string>; bad: Set<string> };
const nameKeyOf = async (db: WritingDb, maker: string, model: string) => Object.values(await nameKeysOf(db, maker, model)).join("\0");

/**
 * The names in a file, and those whose entry the file itself shows to be wrong, before anything is saved. Whoever names
 * a wrong entry as a twin is wrong too, and so on through the whole file. The reasons come later, item by item.
 */
async function readNames(db: WritingDb, input: unknown, reads: ReturnType<typeof readItem>[], checking = false): Promise<FileNames> {
  const file: FileNames = { all: new Set(), bad: new Set() };
  const needs: { key: string; twins: { key: string; open: boolean }[] }[] = [];
  async function readName({ maker, model }: LookInput, { item, whole, refused }: ReturnType<typeof readItem>) {
    const key = await nameKeyOf(db, maker, model);
    const wrongBefore = file.bad.has(key); // another entry of the same name
    file.all.add(key);
    file.bad.add(key); // until everything about it is known to be right
    if (!item || whole || refused.length > 0 || (item.wrongPictures.length > 0 && !checking)) return;
    if ((await repeats(db, item)).length > 0) return;
    const twins = [];
    // Without a link and not saved yet, a twin needs an entry in this file.
    for (const { maker, model, sourceUrl, linkWrong } of item.twins ?? []) twins.push({ key: await nameKeyOf(db, maker, model), open: !sourceUrl && !linkWrong && !(await findLook(db, maker, model)) });
    if (!wrongBefore) file.bad.delete(key);
    needs.push({ key, twins });
  }
  for (const [index, read] of reads.entries()) {
    const raw = (input as ({ maker?: unknown; model?: unknown } | null)[])[index];
    // Only names that could be saved: the database would refuse the whole question for some characters.
    const name = lookInput.safeParse({ category: "other", maker: raw?.maker, model: raw?.model });
    if (!name.success) continue;
    try {
      await readName(name.data, read);
    } catch (error) {
      // The database failed at this one item. It is refused, and the next one goes on.
      reads[index] = { whole: `${read.item?.label ?? rawName(raw, index)}: ${errorText(error)}.`, refused: read.refused };
    }
  }
  for (let before = -1; before < file.bad.size;) {
    before = file.bad.size;
    for (const { key, twins } of needs) if (twins.some((twin) => file.bad.has(twin.key) || (twin.open && !file.all.has(twin.key)))) file.bad.add(key);
  }
  return file;
}

/** Why a twin could not be saved after all items of the file are, as far as that can be known before. */
async function twinProblem(db: WritingDb, saved: SavedState, twin: ParsedTwin, file: FileNames): Promise<string | undefined> {
  const key = await nameKeyOf(db, twin.maker, twin.model);
  if (file.bad.has(key)) return "Its entry in this file is refused, so it cannot be saved.";
  if (await findLook(db, twin.maker, twin.model)) return undefined;
  // Whether the item of that name in this file is saved, only the end shows. So its place in the file makes no difference.
  if (file.all.has(key)) return undefined;
  if (!twin.sourceUrl) return twin.linkWrong ? undefined : "An outside twin needs a source link.";
  const link = saved.outsideTwins.get(key)?.sourceUrl;
  return link && link !== twin.sourceUrl ? "Saved outside twin has a different source link." : undefined;
}

/** Saves items, versions, prices, pictures and fingerprints as not checked yet. */
export async function addItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  const pendingTwins: PendingTwins[] = [];
  const savedItems: { look: LookInput; label: string }[] = [];
  const reads = Array.isArray(input) ? input.map((raw, index) => readItem(raw, index, today)) : [];
  const file = await readNames(db, input, reads);
  const items = await forEachItem(db, input, today, async (item, saved, own) => {
    const { report, whole } = own;
    if (item.wrongPictures.length > 0) report.refused.push(`${item.label}, wrongPictures: Only used with check.`);
    const allowed = new Set(item.different.map(normName));
    const unlisted = saved.exact ? [] : saved.similar.filter((c) => !allowed.has(normName(`${c.maker} ${c.model}`)));
    if (unlisted.length > 0) {
      const msg = `${item.label}: Similar items already exist: ${unlisted.map((c) => `${c.maker} ${c.model}`).join(", ")}.`;
      if (report.refused.length > 0) report.refused.push(msg);
      else whole.push(msg);
    }

    const steps: Step[] = [];
    const pending = emptyReport();
    if (saved.exact) pending.unchanged.push(item.label);
    else {
      steps.push(["insert into looks (category, maker, model) values ($1, $2, $3)", [item.look.category, item.look.maker, item.look.model]]);
      pending.added.push(item.label);
    }

    for (const version of item.versions) {
      const vKey = await versionKeyOf(db, version.json);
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
      const pLabel = `${item.label}, ${pictureName(pic.sha256)}`;
      const savedPic = await findPicture(db, pic);
      if (savedPic && (!saved.exact || savedPic.look_id !== saved.exact.id)) {
        report.refused.push(`${pLabel}: This picture is already used by another item.`);
        continue;
      }
      if (savedPic?.has_fp && pictureDifferences(savedPic, pic).some((field) => field !== "url" && field !== "credit")) {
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
        if (saved.exact && (saved.exact.maker !== item.look.maker || saved.exact.model !== item.look.model)) {
          report.refused.push(`${nLabel}: This item is saved as "${lookLabel(saved.exact.maker, saved.exact.model)}". Write its name and words like that.`);
        } else {
          steps.push([
            "insert into name_fingerprints_models_1 (look_id, words, numbers) select id, $3, $4::vector from looks where maker_key = name_key($1) and model_key = name_key($2)",
            [item.look.maker, item.look.model, item.name.words, item.name.vector],
          ]);
          pending.added.push(nLabel);
          addedName = true;
        }
      } else if (saved.savedWords !== item.name.words) {
        report.refused.push(`${nLabel}: Other words are saved for this item, and what is saved never changes.`);
      } else {
        if ((await nameDistance(db, saved.exact!.id, item.name)) > SAME_PRINT) report.refused.push(`${nLabel}: Other numbers are saved for these words, and what is saved never changes.`);
        else pending.unchanged.push(nLabel);
      }
    }

    let unsavedTwin = false;
    const newTwins: number[] = []; // saved items that are not yet saved as twins of this one
    for (const twin of item.twins ?? []) {
      const problem = await twinProblem(db, saved, twin, file);
      if (problem) report.refused.push(`${item.label}, twin ${lookLabel(twin.maker, twin.model)}: ${problem}`);
      if (problem) continue;
      const look = await findLook(db, twin.maker, twin.model);
      if (look) {
        const pair = saved.exact ? await db.query("select 1 from look_twins where look_id = least($1::bigint, $2::bigint) and twin_id = greatest($1::bigint, $2::bigint)", [saved.exact.id, look.id]) : [];
        if (pair.length === 0) newTwins.push(look.id);
      } else {
        // The outside twins that are saved already have the same link, or `twinProblem` would have said so.
        if (!saved.outsideTwins.has(await nameKeyOf(db, twin.maker, twin.model))) unsavedTwin = true;
      }
    }
    if (touchedPicture || addedName) {
      steps.push(["update looks set checked_at = null, twins_checked_at = null where id = (select id from looks where maker_key = name_key($1) and model_key = name_key($2))", [item.look.maker, item.look.model]]);
    } else if (unsavedTwin || newTwins.length > 0) {
      steps.push(["update looks set twins_checked_at = null where id = (select id from looks where maker_key = name_key($1) and model_key = name_key($2))", [item.look.maker, item.look.model]]);
    }
    // The twins are saved after all items. If that fails, neither may still count as "looks like nothing else".
    if (newTwins.length > 0) steps.push(["update looks set twins_checked_at = null where id = any($1::bigint[])", [newTwins]]);
    if (!(await change(db, saved, steps, pending, own))) return;
    savedItems.push({ look: item.look, label: item.label });

    if (item.twins !== null && item.twins.length > 0) pendingTwins.push({ look: item.look, label: item.label, twins: item.twins, own });
  }, reads);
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
  const reads = Array.isArray(input) ? input.map((raw, index) => readItem(raw, index, today)) : [];
  const file = await readNames(db, input, reads, true);
  type CheckPlan = {
    saved: SavedState; ownKey: string; steps: Step[]; pending: Report; leftOut: string[]; own: ItemReport;
    tLabel: string; twins: { key: string; label: string; refused: boolean }[];
  };
  const plans: CheckPlan[] = [];
  const items = await forEachItem(db, input, today, async (item, saved, own) => {
    const { report, whole } = own;
    if (!saved.exact) {
      if (report.refused.length > 0) { if (whole.length === 0) whole.push(`${item.label}: ${NOTHING}`); }
      else whole.push(`${item.label}: Not found in the database.`);
      return;
    }

    const steps: Step[] = [];
    const pending = emptyReport();
    for (const sha of item.wrongPictures) {
      const pLabel = `${item.label}, ${pictureName(sha)}`;
      if (saved.picturesBySha.has(sha)) pending.removed.push(pLabel);
      else report.refused.push(`${pLabel}: Is not saved for this item.`);
    }
    if (item.wrongPictures.length > 0) {
      steps.push(["delete from reference_pictures where look_id = $1 and sha256 = any($2::text[])", [saved.exact.id, item.wrongPictures]]);
    }

    // The check of the look also confirms its name and its words, so the spelling counts.
    for (const field of ["maker", "model"] as const) {
      if (item.look[field] !== saved.exact[field]) report.refused.push(`${item.label}: The ${field} is saved as "${saved.exact[field]}", not as written in the file.`);
    }
    if (item.name ? item.name.words !== saved.savedWords : saved.savedWords !== undefined && !saved.exact.checked_at) {
      report.refused.push(`${item.label}, words: The words in the file are not the saved ones.`);
    } else if (item.name && (await nameDistance(db, saved.exact.id, item.name)) > SAME_PRINT) {
      report.refused.push(`${item.label}, name fingerprint: Other numbers are saved for these words.`);
    }
    // A checked look needs no pictures in the file. Otherwise every picture and every fact about it must match.
    if (!saved.exact.checked_at || item.hasPictures) {
      const inTheFile = new Set(item.pictures.map(({ sha256 }) => sha256));
      for (const sha of saved.picturesBySha.keys()) {
        if (!inTheFile.has(sha) && !item.wrongPictures.includes(sha)) report.refused.push(`${item.label}, ${pictureName(sha)}: Saved, but not in the file.`);
      }
      for (const pic of item.pictures) {
        const pLabel = `${item.label}, ${pictureName(pic.sha256)}`;
        const savedPic = saved.picturesBySha.has(pic.sha256) ? await findPicture(db, pic) : undefined;
        if (!savedPic) report.refused.push(`${pLabel}: Not found in the database.`);
        else for (const field of pictureDifferences(savedPic, pic)) report.refused.push(`${pLabel}: Another ${field} is saved.`);
      }
    }
    if (saved.exact.checked_at) pending.unchanged.push(item.label);
    else { steps.push(["update looks set checked_at = now() where id = $1", [saved.exact.id]]); pending.checked.push(item.label); }

    const fields: readonly string[] = categories[item.look.category].versionBy;
    const notInFile = "Saved, but not in the file, so it stays unchecked.";
    const inFile = new Map<string, Set<string>>();
    for (const version of item.versions) {
      const vKey = await versionKeyOf(db, version.json);
      inFile.set(vKey, new Set(version.prices.map((price) => price.condition)));
      const existingVersion = saved.versionsByKey.get(vKey);
      if (!existingVersion) { report.refused.push(`${version.label}: Not found in the database.`); continue; }
      const differs = fields.filter((field) => existingVersion.details[field] !== version.details[field]);
      if (differs.length > 0) {
        for (const field of differs) report.refused.push(`${version.label}: The ${field} is saved as "${existingVersion.details[field]}", not as written in the file.`);
      } else if (existingVersion.checked_at) pending.unchanged.push(version.label);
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

    // A checker takes out what they could not confirm. That stays unchecked, the report says so, and it stops nothing.
    const leftOut: string[] = [];
    for (const [vKey, version] of saved.versionsByKey) {
      const parts = fields.flatMap((field) => version.details[field] ?? []);
      const vLabel = `${item.label}, ${parts.length ? parts.join(" ") : "unknown version"}`;
      const conditions = inFile.get(vKey);
      if (!conditions && !version.checked_at) leftOut.push(`${vLabel}: ${notInFile}`);
      for (const price of saved.pricesByKey.values()) {
        if (price.version_id === version.id && !price.checked_at && !conditions?.has(price.condition)) {
          leftOut.push(`${vLabel}, ${price.condition} price: ${notInFile}`);
        }
      }
    }

    const tLabel = `${item.label}, twins check`;
    const twinRefs: { key: string; label: string; refused: boolean }[] = [];
    if (item.twins !== null) {
      const wantedLookIds = new Set<number>();
      const wantedOutside = new Map<string, string>();
      const unlinked: string[] = [];
      let wrongLink = false;
      const respelled: string[] = [];
      for (const twin of item.twins) {
        const found = await findLook(db, twin.maker, twin.model);
        const { maker_key, model_key } = await nameKeysOf(db, twin.maker, twin.model);
        const tKey = `${maker_key}\0${model_key}`;
        const tName = lookLabel(twin.maker, twin.model);
        twinRefs.push({ key: tKey, label: tName, refused: false });
        const stored = found ?? saved.outsideTwins.get(tKey);
        if (stored && (stored.maker !== twin.maker || stored.model !== twin.model)) respelled.push(lookLabel(stored.maker, stored.model));
        if (found) wantedLookIds.add(found.id);
        else {
          if (twin.sourceUrl) wantedOutside.set(tKey, twin.sourceUrl);
          else if (twin.linkWrong) wrongLink = true;
          else unlinked.push(tName);
        }
      }
      const lookMatch = saved.lookTwinIds.size === wantedLookIds.size && [...saved.lookTwinIds].every((id) => wantedLookIds.has(id));
      const outsideMatch = saved.outsideTwins.size === wantedOutside.size &&
        [...saved.outsideTwins.entries()].every(([key, twin]) => wantedOutside.get(key) === twin.sourceUrl);
      if (unlinked.length > 0) append(report.refused, unlinked.map((name) => `${tLabel}: The link of ${name} is missing.`));
      else if (wrongLink) { /* already refused by readItem */ }
      else if (!lookMatch || !outsideMatch) report.refused.push(`${tLabel}: Twins in file do not match the twins saved in the database.`);
      else if (respelled.length > 0) append(report.refused, respelled.map((name) => `${tLabel}: The twin is saved as "${name}", not as written in the file.`));
      else if (saved.exact.twins_checked_at) pending.unchanged.push(tLabel);
      else { steps.push(["update looks set twins_checked_at = now() where id = $1", [saved.exact.id]]); pending.checked.push(tLabel); }
    }

    const ownKey = await nameKeyOf(db, saved.exact.maker, saved.exact.model);
    plans.push({ saved, ownKey, steps, pending, leftOut, own, tLabel, twins: twinRefs });
    if (saved.savedWords === undefined) report.recognition.push(`${item.label}: The app cannot recognise it yet: no name fingerprint.`);
  }, reads);

  // Two-pass refusal: know every entry refused because of the file or what is saved before confirming any item.
  const bad = new Set(file.bad);
  if (Array.isArray(input)) {
    for (const [index, own] of items.entries()) {
      if (own.whole.length === 0 && own.report.refused.length === 0) continue;
      const raw = input[index] as { maker?: unknown; model?: unknown } | null;
      const name = lookInput.safeParse({ category: "other", maker: raw?.maker, model: raw?.model });
      if (name.success) {
        try { bad.add(await nameKeyOf(db, name.data.maker, name.data.model)); } catch { /* ignore unqueryable names */ }
      }
    }
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const plan of plans) {
      for (const twin of plan.twins) {
        if (twin.refused || !bad.has(twin.key)) continue;
        twin.refused = true;
        plan.own.report.refused.push(`${plan.tLabel}: The entry of ${twin.label} in this file is refused.`);
        if (!bad.has(plan.ownKey)) {
          bad.add(plan.ownKey);
          changed = true;
        }
      }
    }
  }

  for (const plan of plans) {
    try {
      if (await change(db, plan.saved, plan.steps, plan.pending, plan.own)) append(plan.own.report.refused, plan.leftOut);
    } catch (error) {
      plan.own.whole.push(`${plan.own.label}: ${errorText(error)}${isStaleError(error) || (error instanceof Error && error.message === STALE_MSG) ? "" : "."}`);
    }
  }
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
