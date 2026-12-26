import { z } from "zod";
import { withoutAddress, type Step, type WritingDb } from "../db/client.ts";
import { storedFingerprint } from "./fingerprint.ts";
import { credit, label as catalogueLabel } from "./names.ts";
import { categories, lookInput, priceInput, versionInput, webLink, type Category, type PriceInput, type VersionDetails } from "./types.ts";

// Two steps, kept apart. Step one (`readEntry`) reads an entry without the database and lists everything that is wrong
// with it. Step two compares the parts that are right with what is saved. One wrong part refuses the whole item.

const parts = ["added", "refreshed", "checked", "unchanged", "removed"] as const;
type Lines = Record<(typeof parts)[number], string[]>;
export type Report = Lines & { refused: string[]; recognition: string[] };
const noLines = (): Lines => ({ added: [], refreshed: [], checked: [], unchanged: [], removed: [] });

type Name = { maker: string; model: string };
type Version = { label: string; details: VersionDetails; prices: PriceInput[] };
type Picture = { url: string; credit?: string | undefined; sha256: string; width: number; height: number; vector: string };
type Twin = Name & { label: string; sourceUrl?: string | undefined; linkWrong: boolean; key?: string };

/** One entry of the file, with only those parts in it that are right, and what became of it. */
type Entry = {
  label: string;
  category?: Category | undefined;
  name?: Name;
  different: string[];
  unreadDifferent: number;
  versions: Version[]; // all whose details are right
  pictures: Picture[];
  /** The numbers of all pictures that say one, and whether that is all of them. Nothing without a list of pictures. */
  shas?: { read: Set<string>; all: boolean };
  twins: Twin[] | null; // all whose name is right
  unreadTwins: number;
  wrongPictures: string[];
  words?: string;
  vector?: string;
  hasWords: boolean;
  /** `whole` holds what concerns the item as a whole, such as a failed save. It comes first and is never cut. */
  whole: string[];
  refused: string[];
  recognition: string[];
  key?: string; // the name as the database compares it
  saved?: Saved;
  done?: Lines; // what was saved or confirmed
};

type SavedPrice = Record<string, unknown> & { id: number; condition: string; priced_on: string; checked_at: string | null };
type SavedVersion = { id: number; details: VersionDetails; details_key: string; checked_at: string | null; prices: SavedPrice[] };
type SavedPicture = { id: number; look_id: number; url: string; credit: string | null; sha256: string; width: number; height: number; numbers: string | null };
/** Everything the decisions about an entry rest on, read in one question. */
type Saved = {
  params: unknown[];
  hash: string;
  own: string | null;
  look: (Name & { id: number; category: string; checked_at: string | null; twins_checked_at: string | null }) | null;
  similar: string[];
  versions: SavedVersion[];
  pictures: SavedPicture[]; // those of the item, and those of others with a number that stands in the file
  words: { words: string; numbers: string } | null;
  lookTwins: number[];
  outsideTwins: (Name & { key: string; source_url: string })[];
  twins: { key: string; look: (Name & { id: number }) | null }[]; // for each twin in the file
  versionKeys: string[]; // for each version in the file
};

/**
 * The one lock every save takes, so the guard below stays true until the transaction ends.
 * Only this tool writes these tables today. Any other code that writes to them later must
 * take the same lock: `select pg_advisory_xact_lock(CATALOGUE_LOCK)` first in its transaction.
 */
export const CATALOGUE_LOCK = 7003003;
const LOCK: Step = ["select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]];
const STALE = "Something else changed this item meanwhile. Run the file again.";
const NOTHING = "Nothing about this item was changed. Correct what is listed here and run the file again.";
const TWICE = "Appears twice in this item.";
const refusedTwin = (name: string) => `Its twin ${name} is refused in this file, so this item is not saved either.`;
const SHOWN_REFUSALS = 20;
/** No entry has more fields than this, only a list in one can. */
const SHOWN_ISSUES = 40;
/** Fingerprints count as the same up to this cosine distance. */
const SAME_PRINT = 0.001;

const nameOf = ({ maker, model }: Name) => `${maker} ${model}`;
const plain = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
/** Whether a line is this name, or this name and a comma and more, however it is spaced or capitalised. "S24+" and "S24 Ultra" are not "S24". */
const beginsWith = (line: string, name: string) => plain(line) === plain(name) || plain(line).startsWith(`${plain(name)},`);
const errorText = (error: unknown) => withoutAddress(error instanceof Error ? error.message : "Database error").replace(/\.?$/, ".");
/** Enough to find a picture in the file again. */
const pictureName = (sha256: string) => `picture ${sha256.slice(0, 8)}`;
/** A spread into push() passes every entry as an argument, and a long list ends the run. */
function append(target: string[], entries: Iterable<string>) {
  for (const entry of entries) target.push(entry);
}

// Step one: what the file says, without the database.

type Issue = z.core.$ZodIssue;
/** Everything that is wrong, each with the name of its field. */
function sentence(issues: Issue[]): string {
  const lines = issues.slice(0, SHOWN_ISSUES).map(({ path, message }) => (path.length ? `${path.join(".")} ${message}` : message));
  if (issues.length > SHOWN_ISSUES) lines.push(`and ${issues.length - SHOWN_ISSUES} more`);
  return withoutAddress(`${lines.join(", ")}.`);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const list = z.array(z.unknown());
const anything = z.unknown().optional();
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "must be a 64-character lowercase hex sha256");
const side = z.int().positive().max(100_000, "must be at most 100,000");
/** What can be seen, made into numbers by scripts/fingerprint-names.py. */
const wordsInput = catalogueLabel(200, 40);
const itemFields = z.strictObject({
  category: lookInput.shape.category, maker: anything, model: anything, different: list.optional(), twins: list.nullable(), versions: list,
  pictures: list.optional(), wrongPictures: list.optional(), words: anything, nameFingerprint: anything,
});
// Not z.record: it silently drops "__proto__". The object goes on as it is, so the strict schema sees every key.
const versionFields = z.strictObject({ details: z.custom<object>(isObject, "must be an object"), prices: list });
const twinFields = z.strictObject({ maker: anything, model: anything, sourceUrl: webLink.optional() });
const pictureFields = z.strictObject({ url: webLink, credit: credit(200).optional(), sha256: sha256Schema, width: side, height: side, fingerprint: anything });

/** Reads each field on its own, so a wrong or unknown one hides no other. `values` has only those that are right. */
function readFields<S extends z.ZodRawShape>(fields: z.ZodObject<S, z.core.$strict>, raw: unknown) {
  const all = fields.safeParse(raw);
  if (all.success) return { values: all.data as Partial<typeof all.data>, issues: [] };
  const values: Record<string, unknown> = {};
  if (isObject(raw)) {
    for (const [key, field] of Object.entries(fields.shape)) {
      const read = z.safeParse(field, raw[key]);
      if (read.success && read.data !== undefined) values[key] = read.data;
    }
  }
  return { values: values as Partial<z.output<typeof fields>>, issues: all.error.issues };
}

const nameFields = z.strictObject({ maker: lookInput.shape.maker, model: lookInput.shape.model });
/** The rules for a name do not depend on the category, so any will do. Both are read together only when each is right. */
function readName({ maker, model }: Record<string, unknown>): { name?: Name; issues: Issue[] } {
  const { issues } = readFields(nameFields, { maker, model });
  const both = lookInput.safeParse({ category: "other", maker, model });
  return both.data ? { name: { maker: both.data.maker, model: both.data.model }, issues } : { issues: issues.length > 0 ? issues : both.error.issues };
}

/** What is wrong with these numbers, if anything. The length is checked before any entry, so a huge list costs nothing. */
function readNumbers(numbers: unknown): { vector?: string; problem?: string } {
  if (!Array.isArray(numbers) || numbers.length !== 512) return { problem: "must be a list of 512 numbers." };
  try {
    return { vector: storedFingerprint(numbers) };
  } catch (error) {
    return { problem: errorText(error) };
  }
}

/** The rules for a price of this category, and those for each of its fields alone. */
function priceRules(category: Category | undefined, today: string) {
  const rules = priceInput(category ?? "other", today);
  return { category, today, rules, fields: z.strictObject(rules.shape) };
}
type PriceRules = ReturnType<typeof priceRules>;

/**
 * Reads a price. When a field cannot be read, the rules for the price as a whole are judged as if that field had the
 * value that makes the least trouble. A rule that is broken even then is broken whatever the field should have said.
 */
function readPrice(raw: unknown, { category, today, rules, fields }: PriceRules): { condition?: string | undefined; price?: PriceInput | undefined; issues: Issue[] } {
  const { values, issues } = readFields(fields, raw);
  if (!isObject(raw)) return { issues };
  const given = Array.isArray(raw.moreSourceUrls) ? raw.moreSourceUrls : [];
  const readable = given.flatMap((link) => webLink.safeParse(link).data ?? []);
  // The rules look only at the site of a link. One of each is enough, and every site is checked in batches that fit the limit.
  const links = [...new Map(readable.map((link) => [new URL(link).hostname, link])).values()];
  const groups = links.length > 18 ? Array.from({ length: Math.ceil(links.length / 18) }, (_, i) => links.slice(i * 18, (i + 1) * 18)) : [links];
  const lowest = categories[category ?? "other"].dollars[0] * 100;
  const bases = values.basis ? [values.basis] : values.condition === "new" ? ["retail"] : values.condition ? ["listings", "guides"] : ["retail", "listings", "guides"];
  const kindestFor = (chunk: string[], i: number) => ({
    currency: "USD", sourceName: "Unknown", evidenceCount: 1_000_000, provider: "auto.dev", pricedOn: today, sourceUrl: "https://one.invalid/",
    moreSourceUrls: i === 0 && given.length > 0 && readable.length === given.length ? chunk : [...chunk, "https://two.invalid/", "https://three.invalid/"],
    lowCents: values.highCents ?? lowest, highCents: values.lowCents ?? lowest,
  });
  const firstAttempts = bases.map((basis) => rules.safeParse({ ...kindestFor(groups[0]!, 0), condition: basis === "retail" ? "new" : "used", ...values, basis }));
  // Without a known category nobody knows how much it may cost.
  const customOf = (error: z.ZodError | undefined) => (error?.issues ?? []).filter(({ code, message }) => code === "custom" && (category || !message.startsWith("is not sensible for a ")));
  const broken = bases.map((basis, b) => {
    const found = groups.flatMap((chunk, i) => customOf((i === 0 ? firstAttempts[b]! : rules.safeParse({ ...kindestFor(chunk, i), condition: basis === "retail" ? "new" : "used", ...values, basis })).error));
    return [...new Map(found.map((issue) => [`${String(issue.path[0])}\0${issue.message}`, issue])).values()];
  });
  const always = broken[0]!.filter((issue) => broken.every((others) => others.some(({ path, message }) => path[0] === issue.path[0] && message === issue.message)));
  const all = [...issues, ...always];
  return { condition: values.condition, issues: all, ...(all.length === 0 ? { price: firstAttempts[0]!.data } : {}) };
}

function rawLabel(raw: unknown, index: number): string {
  const text = isObject(raw) ? [raw.maker, raw.model].map((part) => (typeof part === "string" ? part : "")).join(" ").trim() : "";
  return text ? withoutAddress(text) : `Item ${index + 1}`;
}

/** Reads one entry and lists everything that is wrong with it. */
function readEntry(raw: unknown, index: number, today: string, checking: boolean): Entry {
  const { values, issues } = readFields(itemFields, raw);
  const { name, issues: nameIssues } = isObject(raw) ? readName(raw) : { issues: [] };
  const label = name ? nameOf(name) : rawLabel(raw, index);
  const { category } = values;
  const entry: Entry = {
    label, category, different: [], unreadDifferent: 0, versions: [], pictures: [], twins: values.twins ? [] : null, unreadTwins: 0, wrongPictures: [],
    hasWords: false, whole: [], refused: [], recognition: [],
  };
  if (name) entry.name = name;
  const wrong = [...issues, ...nameIssues];
  if (wrong.length > 0) entry.whole.push(`${label}: ${sentence(wrong)}`);
  if (!isObject(raw)) return entry;
  if (raw.different !== undefined && !values.different) entry.unreadDifferent = Infinity;
  const refuse = (part: string, reason: string) => entry.refused.push(`${label}, ${part}: ${reason}`);

  const rules = priceRules(category, today);
  for (const [i, rawVersion] of (values.versions ?? []).entries()) {
    const version = readFields(versionFields, rawVersion);
    let part = `version ${i + 1} of the file`;
    if (version.issues.length > 0) refuse(part, sentence(version.issues));
    // Without a known category there are no rules for the details.
    const details = category && version.values.details ? versionInput(category).safeParse(version.values.details) : undefined;
    if (details?.error) refuse(part, sentence(details.error.issues));
    if (details?.data) part = Object.values(details.data).join(" ") || "unknown version";
    const prices: PriceInput[] = [];
    const seen = new Set<string>();
    for (const rawPrice of version.values.prices ?? []) {
      const { condition, price, issues } = readPrice(rawPrice, rules);
      if (issues.length > 0) refuse(`${part}, price`, sentence(issues));
      if (condition && seen.has(condition)) refuse(`${part}, ${condition} price`, TWICE);
      if (condition) seen.add(condition);
      if (price) prices.push(price);
    }
    if (details?.data) entry.versions.push({ label: `${label}, ${part}`, details: details.data, prices });
  }

  const shas = { read: new Set<string>(), all: true };
  if (raw.pictures !== undefined) entry.shas = shas;
  if (raw.pictures !== undefined && !values.pictures) shas.all = false;
  for (const [i, rawPicture] of (values.pictures ?? []).entries()) {
    const { values: picture, issues } = readFields(pictureFields, rawPicture);
    const { sha256 } = picture;
    const part = sha256 ? pictureName(sha256) : `picture ${i + 1} of the file`;
    if (issues.length > 0) refuse(part, sentence(issues));
    const { vector, problem } = readNumbers(picture.fingerprint);
    if (problem && isObject(rawPicture)) refuse(part, `fingerprint ${problem}`);
    if (!sha256) { shas.all = false; continue; }
    if (shas.read.has(sha256)) refuse(part, TWICE);
    else if (issues.length === 0 && vector) entry.pictures.push({ ...(picture as Required<typeof picture>), vector });
    shas.read.add(sha256);
  }

  for (const [i, rawTwin] of (values.twins ?? []).entries()) {
    const twin = readFields(twinFields, rawTwin);
    const { name, issues } = isObject(rawTwin) ? readName(rawTwin) : { issues: [] };
    const part = `twin ${name ? nameOf(name) : `${i + 1} of the file`}`;
    const wrong = [...twin.issues, ...issues];
    if (wrong.length > 0) refuse(part, sentence(wrong));
    const { sourceUrl } = twin.values;
    if (!name) entry.unreadTwins += 1;
    else entry.twins!.push({ ...name, label: `${label}, ${part}`, sourceUrl, linkWrong: !sourceUrl && (rawTwin as Record<string, unknown>).sourceUrl !== undefined });
  }

  for (const other of values.different ?? []) {
    const read = z.string().min(1).safeParse(other);
    if (read.data) entry.different.push(read.data);
    else {
      refuse("different", sentence(read.error!.issues));
      entry.unreadDifferent += 1;
    }
  }

  if (!checking && values.wrongPictures?.length) refuse("wrongPictures", "Only used with check.");
  for (const sha of values.wrongPictures ?? []) {
    const read = sha256Schema.safeParse(sha);
    if (read.error) { refuse("wrongPictures", sentence(read.error.issues)); continue; }
    if (entry.wrongPictures.includes(read.data)) { refuse(pictureName(read.data), "Appears twice in wrongPictures."); continue; }
    if (shas.read.has(read.data)) refuse(pictureName(read.data), "Listed in both pictures and wrongPictures.");
    entry.wrongPictures.push(read.data);
  }

  const { words, nameFingerprint } = raw;
  entry.hasWords = words !== undefined || nameFingerprint !== undefined;
  if (entry.hasWords) {
    const part = "name fingerprint";
    if (words === undefined || nameFingerprint === undefined) refuse(part, "words and nameFingerprint go together.");
    const line = wordsInput.safeParse(words);
    if (words !== undefined && line.error) refuse(part, `words ${sentence(line.error.issues)}`);
    if (line.data && entry.name) {
      if (beginsWith(line.data, label)) entry.words = line.data;
      else refuse(part, `words must be "${label}", or begin with it and a comma.`);
    }
    const { vector, problem } = readNumbers(nameFingerprint);
    if (nameFingerprint !== undefined && problem) refuse(part, `nameFingerprint ${problem}`);
    if (vector) entry.vector = vector;
  }
  return entry;
}

// Step two: what is saved.

const STATE = `
  select md5(state::text) as hash, state from (
    with me as (select * from looks where maker_key = name_key($1) and model_key = name_key($2))
    select jsonb_build_object(
      'own', name_key($1) || ' ' || name_key($2),
      'look', (select to_jsonb(me) from me),
      'similar', (select coalesce(jsonb_agg(s.maker || ' ' || s.model order by s.look_id), '[]') from similar_looks($1, $2) s where s.look_id not in (select id from me)),
      'versions', (select coalesce(jsonb_agg(to_jsonb(v) || jsonb_build_object('prices',
          (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from prices p where p.version_id = v.id)) order by v.id), '[]')
        from versions v where v.look_id in (select id from me)),
      'pictures', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('numbers',
          (select f.numbers::text from fingerprints_models_1 f where f.picture_id = r.id)) order by r.id), '[]')
        from reference_pictures r where r.look_id in (select id from me) or r.sha256 = any($3::text[])),
      'words', (select jsonb_build_object('words', n.words, 'numbers', n.numbers::text) from name_fingerprints_models_1 n where n.look_id in (select id from me)),
      'lookTwins', (select coalesce(jsonb_agg(t.look_id + t.twin_id - me.id order by t.look_id, t.twin_id), '[]') from look_twins t join me on me.id in (t.look_id, t.twin_id)),
      'outsideTwins', (select coalesce(jsonb_agg(to_jsonb(o) || jsonb_build_object('key', o.maker_key || ' ' || o.model_key) order by o.maker_key, o.model_key), '[]')
        from outside_twins o where o.look_id in (select id from me)),
      'twins', (select coalesce(jsonb_agg(jsonb_build_object('key', k.maker || ' ' || k.model, 'look',
          (select jsonb_build_object('id', l.id, 'maker', l.maker, 'model', l.model) from looks l where l.maker_key = k.maker and l.model_key = k.model)) order by k.place), '[]')
        from (select name_key(t.name ->> 'maker') as maker, name_key(t.name ->> 'model') as model, t.place
          from jsonb_array_elements($4::text::jsonb) with ordinality t(name, place)) k),
      'versionKeys', (select coalesce(jsonb_agg(version_key(t.details) order by t.place), '[]') from jsonb_array_elements($5::text::jsonb) with ordinality t(details, place))
    ) as state
  ) s`;

/** Asks once for everything that is saved about an entry, with a hash of it for the guard. */
async function load(db: WritingDb, { name, pictures, twins, versions }: Entry): Promise<Saved> {
  const names = (twins ?? []).map(({ maker, model }) => ({ maker, model }));
  const params = [name?.maker ?? null, name?.model ?? null, pictures.map(({ sha256 }) => sha256), JSON.stringify(names), JSON.stringify(versions.map(({ details }) => details))];
  const [row] = await db.query<{ hash: string; state: Omit<Saved, "params" | "hash"> }>(STATE, params);
  return { params, hash: row!.hash, ...row!.state };
}

/** Runs the steps only if nothing the decisions rest on has changed since it was read. */
async function runGuarded(db: WritingDb, states: Saved[], steps: Step[]) {
  try {
    await db.together([LOCK, ...states.map(({ params, hash }): Step => [`select 1 / count(*) as ok from (${STATE}) g where g.hash = $6`, [...params, hash]]), ...steps]);
  } catch (error) {
    if ((error as { code?: string }).code === "22012" || /division by zero/i.test(String(error))) throw new Error(STALE);
    throw error;
  }
}

type Refusable = Pick<Entry, "label" | "key" | "twins" | "whole" | "refused">;
const isWrong = ({ whole, refused }: Refusable) => whole.length > 0 || refused.length > 0;

/** Whoever is linked to a refused entry as a twin in this file is refused too, whichever names the other, and through a chain. */
function spreadFile(entries: Refusable[]) {
  const labelOfKey = new Map<string, string>();
  const links = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!links.has(a)) links.set(a, new Set());
    links.get(a)!.add(b);
  };
  for (const entry of entries) {
    if (entry.key && !labelOfKey.has(entry.key)) labelOfKey.set(entry.key, entry.label);
  }
  for (const entry of entries) {
    if (!entry.key) continue;
    for (const twin of entry.twins ?? []) {
      if (!twin.key || !labelOfKey.has(twin.key)) continue;
      link(entry.key, twin.key);
      link(twin.key, entry.key);
    }
  }
  const bad = new Set(entries.filter(isWrong).flatMap(({ key }) => key ?? []));
  const said = new Set<string>();
  for (let before = -1; before !== bad.size;) {
    before = bad.size;
    for (const [index, entry] of entries.entries()) {
      if (!entry.key) continue;
      for (const otherKey of links.get(entry.key) ?? []) {
        const edge = `${index}\0${otherKey}`;
        if (said.has(edge) || !bad.has(otherKey)) continue;
        said.add(edge);
        entry.refused.push(`${entry.label}: ${refusedTwin(labelOfKey.get(otherKey)!)}`);
        bad.add(entry.key);
      }
    }
  }
}

/** Whoever names a refused entry as a twin is refused too, and so on through the whole file. */
function spread(entries: Refusable[], reason: string) {
  const bad = new Set(entries.filter(isWrong).flatMap(({ key }) => key ?? []));
  const said = new Set<Twin>();
  for (let before = -1; before !== bad.size;) {
    before = bad.size;
    for (const { key, twins, refused } of entries) {
      for (const twin of twins ?? []) {
        if (said.has(twin) || twin.key === key || !bad.has(twin.key ?? "")) continue;
        said.add(twin);
        refused.push(`${twin.label}: ${reason}`);
        if (key) bad.add(key);
      }
    }
  }
}

/** Why this twin cannot be saved. One that stands in the same file is saved with it, so its place there makes no difference. */
function twinProblem(saved: Saved, twin: Twin, inFile?: Set<string>): string | undefined {
  const { key, look } = saved.twins.find((other) => other.key === twin.key)!;
  if (look || inFile?.has(key) || twin.linkWrong) return undefined;
  if (!twin.sourceUrl) return "An outside twin needs a source link.";
  const link = saved.outsideTwins.find((other) => other.key === key)?.source_url;
  return link && link !== twin.sourceUrl ? "Saved outside twin has a different source link." : undefined;
}

/** Reads all entries, then finds what stands twice in an item or in the file, however it is spelled. Nothing is saved yet. */
async function readFile(db: WritingDb, input: unknown[], today: string, checking: boolean): Promise<{ entries: Entry[]; names: Set<string> }> {
  const entries = input.map((raw, index) => readEntry(raw, index, today, checking));
  const places = new Map<string, number[]>();
  for (const [index, entry] of entries.entries()) {
    const { name, twins, versions, refused } = entry;
    if (!name && !twins?.length && versions.length === 0) continue; // nothing in it can be compared
    try {
      const saved = await load(db, entry);
      entry.saved = saved;
      if (saved.own) entry.key = saved.own;
      const seen = new Set<string>();
      for (const [i, version] of versions.entries()) {
        const key = `version ${saved.versionKeys[i]}`;
        if (seen.has(key)) refused.push(`${version.label}: ${TWICE}`);
        seen.add(key);
      }
      for (const [i, twin] of (twins ?? []).entries()) {
        const { key } = saved.twins[i]!;
        twin.key = key;
        if (key === entry.key) refused.push(`${twin.label}: An item cannot be its own twin.`);
        else if (seen.has(key)) refused.push(`${twin.label}: ${TWICE}`);
        seen.add(key);
      }
    } catch (error) {
      entry.whole.push(`${entry.label}: ${errorText(error)}`);
      // Its name still counts for the other entries.
      const again = name && await db.query<{ key: string }>("select name_key($1) || ' ' || name_key($2) as key", [name.maker, name.model]).catch(() => []);
      if (again?.[0]) entry.key = again[0].key;
    }
    if (!entry.key) continue;
    const same = places.get(entry.key);
    if (same) same.push(index + 1);
    else places.set(entry.key, [index + 1]);
  }
  for (const entry of entries) {
    const same = places.get(entry.key ?? "") ?? [];
    const [last, ...more] = [same.length > SHOWN_REFUSALS ? `${same.length - SHOWN_REFUSALS} more` : same.at(-1), ...same.slice(0, Math.min(SHOWN_REFUSALS, same.length - 1))];
    if (same.length > 1) entry.whole.push(`${entry.label}: This item stands twice in this file (entries ${more.join(", ")} and ${last}).`);
  }
  return { entries, names: new Set(places.keys()) };
}

/** The only way to change an item. */
async function change(db: WritingDb, entry: Entry, steps: Step[], lines: Lines) {
  if (isWrong(entry)) return;
  await runGuarded(db, [entry.saved!], steps);
  entry.done = lines;
}

/** One report from those of the entries, with a very long list of refusals cut short. */
function combine(entries: Entry[]): Report {
  const all: Report = { ...noLines(), refused: [], recognition: [] };
  for (const { label, whole, refused, recognition, done } of entries) {
    if (done) for (const part of parts) append(all[part], done[part]);
    append(all.recognition, recognition);
    append(all.refused, whole);
    if (!done && whole.length === 0 && refused.length > 0) all.refused.push(`${label}: ${NOTHING}`);
    append(all.refused, refused.slice(0, SHOWN_REFUSALS));
    if (refused.length > SHOWN_REFUSALS) all.refused.push(`${label}: And ${refused.length - SHOWN_REFUSALS} more refusals.`);
  }
  return all;
}
const notAList = (): Report => ({ ...noLines(), refused: ["File: Expected a list of items."], recognition: [] });

/** A price as the database keeps it. */
const priceRow = (price: PriceInput) => ({
  condition: price.condition, low_cents: price.lowCents, high_cents: price.highCents, basis: price.basis, evidence_count: price.evidenceCount,
  source_url: price.sourceUrl, source_name: price.sourceName, source_credit: price.sourceCredit ?? null, more_source_urls: price.moreSourceUrls,
  provider: price.provider, priced_on: price.pricedOn,
});
const samePrice = (saved: SavedPrice, price: PriceInput) => Object.entries(priceRow(price)).every(([field, value]) => JSON.stringify(saved[field]) === JSON.stringify(value));

/** Whether two fingerprints, both of length 1, are of different things. */
function printsDiffer(saved: string, vector: string): boolean {
  const [a, b] = [JSON.parse(saved), JSON.parse(vector)] as [number[], number[]];
  return 1 - a.reduce((sum, number, i) => sum + number * b[i]!, 0) > SAME_PRINT;
}

// Found by name inside the transaction, because the item may be saved in it.
const ME = "(select id from looks where maker_key = name_key($1) and model_key = name_key($2))";

/** What `add` does with an entry. What cannot be saved goes into its refusals. */
function planAdd(entry: Entry, saved: Saved): { steps: Step[]; lines: Lines } {
  const { label, category, refused } = entry;
  const { maker, model } = entry.name!;
  const steps: Step[] = [];
  const lines = noLines();

  const allowed = new Set(entry.different.map(plain));
  const unlisted = saved.look ? [] : saved.similar.filter((name) => !allowed.has(plain(name)));
  // As many as cannot be read in `different` may be named there.
  if (unlisted.length > entry.unreadDifferent) (refused.length > 0 ? refused : entry.whole).push(`${label}: Similar items already exist: ${unlisted.join(", ")}.`);

  if (saved.look) lines.unchanged.push(label);
  else {
    steps.push(["insert into looks (category, maker, model) values ($1, $2, $3)", [category, maker, model]]);
    lines.added.push(label);
  }

  for (const [i, version] of entry.versions.entries()) {
    const json = JSON.stringify(version.details);
    const savedVersion = saved.versions.find((other) => other.details_key === saved.versionKeys[i]);
    if (savedVersion) lines.unchanged.push(version.label);
    else {
      steps.push([`insert into versions (look_id, details) values (${ME}, $3::text::jsonb)`, [maker, model, json]]);
      lines.added.push(version.label);
    }
    for (const price of version.prices) {
      const part = `${version.label}, ${price.condition} price`;
      const savedPrice = savedVersion?.prices.find(({ condition }) => condition === price.condition);
      if (savedPrice && samePrice(savedPrice, price)) { lines.unchanged.push(part); continue; }
      if (savedPrice && price.pricedOn <= savedPrice.priced_on) { refused.push(`${part}: An existing price has the same or a newer date with different facts.`); continue; }
      if (savedPrice) steps.push(["delete from prices where id = $1", [savedPrice.id]]);
      const row = priceRow(price);
      steps.push([
        `insert into prices (version_id, ${Object.keys(row).join(", ")}) values
          ((select id from versions where look_id = ${ME} and details_key = version_key($3::text::jsonb)), $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13, $14::date)`,
        [maker, model, json, ...Object.values(row)],
      ]);
      (savedPrice ? lines.refreshed : lines.added).push(part);
    }
  }

  let recheck = false; // whether what the check of the item confirmed has changed
  for (const picture of entry.pictures) {
    const part = `${label}, ${pictureName(picture.sha256)}`;
    const old = saved.pictures.find(({ sha256 }) => sha256 === picture.sha256);
    if (old && old.look_id !== saved.look?.id) { refused.push(`${part}: This picture is already used by another item.`); continue; }
    if (old?.numbers && (old.width !== picture.width || old.height !== picture.height || printsDiffer(old.numbers, picture.vector))) {
      refused.push(`${part}: Different size or fingerprint for the same picture. Name it in wrongPictures with check first, then add it again.`);
      continue;
    }
    const by = picture.credit ?? old?.credit ?? null; // a saved credit is never lost
    const moved = old && (old.url !== picture.url || old.credit !== by);
    if (old?.numbers && !moved) { lines.unchanged.push(part); continue; }
    if (old) steps.push(["delete from reference_pictures where id = $1", [old.id]]);
    steps.push(
      [`insert into reference_pictures (look_id, url, credit, sha256, width, height) values (${ME}, $3, $4, $5, $6, $7)`, [maker, model, picture.url, by, picture.sha256, picture.width, picture.height]],
      ["insert into fingerprints_models_1 (picture_id, numbers) values ((select id from reference_pictures where sha256 = $1), $2::vector)", [picture.sha256, picture.vector]],
    );
    (moved ? lines.refreshed : lines.added).push(part);
    recheck = true;
  }

  const { words, vector } = entry;
  const part = `${label}, name fingerprint`;
  if (words && !saved.words && saved.look && nameOf(saved.look) !== label) refused.push(`${part}: This item is saved as "${nameOf(saved.look)}". Write its name and words like that.`);
  else if (words && saved.words && saved.words.words !== words) refused.push(`${part}: Other words are saved for this item, and what is saved never changes.`);
  else if (words && vector && saved.words) {
    if (printsDiffer(saved.words.numbers, vector)) refused.push(`${part}: Other numbers are saved for these words, and what is saved never changes.`);
    else lines.unchanged.push(part);
  } else if (words && vector) {
    steps.push([`insert into name_fingerprints_models_1 (look_id, words, numbers) values (${ME}, $3, $4::vector)`, [maker, model, words, vector]]);
    lines.added.push(part);
    recheck = true;
  }

  // The twins are saved after all items. If that fails, none of them may still count as "looks like nothing else".
  const newLooks = saved.twins.flatMap(({ look }) => (look && !saved.lookTwins.includes(look.id) ? look.id : []));
  const unsaved = newLooks.length > 0 || saved.twins.some(({ key, look }) => !look && !saved.outsideTwins.some((other) => other.key === key));
  if (recheck) steps.push([`update looks set checked_at = null, twins_checked_at = null where id = ${ME}`, [maker, model]]);
  else if (unsaved) steps.push([`update looks set twins_checked_at = null where id = ${ME}`, [maker, model]]);
  if (newLooks.length > 0) steps.push(["update looks set twins_checked_at = null where id = any($1::bigint[])", [newLooks]]);
  return { steps, lines };
}

/** Saves items, versions, prices, pictures and fingerprints as not checked yet. */
export async function addItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  if (!Array.isArray(input)) return notAList();
  const { entries, names } = await readFile(db, input, today, false);
  for (const { label, category, saved, twins, whole, refused } of entries) {
    if (saved?.look && category && saved.look.category !== category) {
      whole.push(`${label}: Saved under category ${saved.look.category}, not ${category}.`);
    }
    for (const twin of twins ?? []) {
      const problem = saved && twinProblem(saved, twin, names);
      if (problem) refused.push(`${twin.label}: ${problem}`);
    }
  }
  spreadFile(entries);

  const missing: string[][] = [];
  for (const entry of entries) {
    if (!entry.key || !entry.saved) continue;
    try {
      const saved = entry.saved = await load(db, entry); // again, because items before it are saved now
      if (saved.look && entry.category && saved.look.category !== entry.category && !entry.whole.some((line) => line.startsWith(`${entry.label}: Saved under category `))) {
        entry.whole.push(`${entry.label}: Saved under category ${saved.look.category}, not ${entry.category}.`);
      }
      const { steps, lines } = planAdd(entry, saved);
      await change(db, entry, steps, lines);
      if (!entry.done) continue;
      const picture = entry.pictures.length > 0 || saved.pictures.some(({ numbers }) => numbers);
      const price = [...entry.versions, ...saved.versions].some(({ prices }) => prices.length > 0);
      missing.push([picture ? "" : "no picture", entry.words || saved.words ? "" : "no name fingerprint", price ? "" : "no price"].filter(Boolean));
      if (missing.at(-1)!.length > 0) entry.recognition.push(`${entry.label}: ${missing.at(-1)!.join(", ")}.`);
    } catch (error) {
      entry.whole.push(`${entry.label}: ${errorText(error)}`);
    }
  }
  await saveTwins(db, entries.filter(({ done, twins }) => done && twins?.length));
  const report = combine(entries);
  if (missing.length > 0) report.recognition.unshift(`The app could recognise ${missing.filter((lacks) => lacks.length === 0).length} of ${missing.length} items once they are checked.`);
  return report;
}

/** Saves the twins of all saved items. Items that name each other, directly or through others, are saved together or not at all. */
async function saveTwins(db: WritingDb, entries: Entry[]) {
  const refuse = async (entry: Entry, reason: string) => {
    entry.whole.push(`${entry.label}${reason}`);
    await forgetTwinsCheck(db, entry).catch(() => {});
  };

  // An entry that names a refused one is refused too, and that is known before the first twin is saved.
  const plans: Refusable[] = [];
  for (const entry of entries) {
    const { label, key, twins } = entry;
    const plan: Refusable = { label, key: key!, twins, whole: [], refused: [] };
    plans.push(plan);
    try {
      const saved = await load(db, entry);
      for (const twin of twins!) {
        const problem = twinProblem(saved, twin);
        if (problem) plan.refused.push(`${twin.label}: ${problem}`);
      }
    } catch (error) {
      plan.whole.push(errorText(error));
    }
  }
  spread(plans, "Its own twins are refused, so this pair is not saved.");
  const groupOf = new Map<string, Set<Entry>>();
  for (const [i, { whole, refused }] of plans.entries()) {
    const entry = entries[i]!;
    for (const problem of whole) await refuse(entry, `, twins: ${problem}`);
    if (refused.length > 0) await refuse(entry, ": None of its twins were saved. Correct what is listed here and run the file again.");
    append(entry.refused, refused);
    if (whole.length === 0 && refused.length === 0) groupOf.set(entry.key!, new Set([entry]));
  }
  for (const own of [...groupOf.values()].flatMap((group) => [...group])) {
    for (const { key } of own.twins!) {
      const [mine, other] = [groupOf.get(own.key!)!, groupOf.get(key!)];
      if (!other || other === mine) continue;
      for (const entry of other) groupOf.set(entry.key!, mine.add(entry));
    }
  }

  const forget = "delete from outside_twins where look_id = $1 and maker_key = name_key($2) and model_key = name_key($3)";
  for (const group of new Set(groupOf.values())) {
    try {
      const [states, steps, pairs]: [Saved[], Step[], Set<string>] = [[], [], new Set()];
      const lines: [string[], string][] = [];
      for (const entry of group) {
        const saved = await load(db, entry); // again, because saving another group may have changed something
        states.push(saved);
        if (!saved.look) throw new Error(STALE);
        const { id } = saved.look;
        for (const [i, twin] of entry.twins!.entries()) {
          if (twinProblem(saved, twin)) throw new Error(STALE);
          const { look, key } = saved.twins[i]!;
          const pair = look ? [id, look.id].sort((a, b) => a - b) : [];
          const old = look ? saved.lookTwins.includes(look.id) || pairs.has(pair.join()) : saved.outsideTwins.some((other) => other.key === key);
          lines.push([old ? entry.done!.unchanged : entry.done!.added, twin.label]);
          if (look) {
            pairs.add(pair.join());
            if (!old) steps.push(["insert into look_twins (look_id, twin_id) values ($1, $2)", pair], ["update looks set twins_checked_at = null where id in ($1, $2)", pair]);
            steps.push([forget, [id, twin.maker, twin.model]], [forget, [look.id, entry.name!.maker, entry.name!.model]]);
          } else if (!old) {
            steps.push(
              ["insert into outside_twins (look_id, maker, model, source_url) values ($1, $2, $3, $4)", [id, twin.maker, twin.model, twin.sourceUrl]],
              ["update looks set twins_checked_at = null where id = $1", [id]],
            );
          }
        }
      }
      await runGuarded(db, states, steps);
      for (const [target, line] of lines) target.push(line);
    } catch (error) {
      for (const entry of group) await refuse(entry, `, twins: ${errorText(error)}`);
    }
  }
}

/**
 * Twins that are not saved leave a gap. So neither side counts as "looks like nothing else", whoever checked it meanwhile.
 * The database decides that at this moment, so a newer check of twins that are saved stays.
 */
async function forgetTwinsCheck(db: WritingDb, { name, twins }: Entry) {
  const sql = `
    with me as (select id from looks where maker_key = name_key($1) and model_key = name_key($2)),
      other as (select id from looks where maker_key = name_key($3) and model_key = name_key($4))
    update looks set twins_checked_at = null
    where twins_checked_at is not null and id in (select id from me union select id from other)
      and not exists (select from look_twins t, me, other where t.look_id = least(me.id, other.id) and t.twin_id = greatest(me.id, other.id))
      and (exists (select from other) or not exists (
        select from outside_twins o, me where o.look_id = me.id and o.maker_key = name_key($3) and o.model_key = name_key($4) and o.source_url = $5))`;
  await db.together([LOCK, ...twins!.map((twin): Step => [sql, [name!.maker, name!.model, twin.maker, twin.model, twin.sourceUrl ?? null]])]);
}

/** What `check` confirms of an entry, and what the file leaves out. What does not match goes into the refusals. */
function planCheck(entry: Entry, saved: Saved): { steps: Step[]; lines: Lines; leftOut: string[] } {
  const { label, name, refused, shas } = entry;
  const look = saved.look!;
  const steps: Step[] = [];
  const lines = noLines();
  const confirm = (table: string, field: string, id: number, checked: string | null, line: string) => {
    if (!checked) steps.push([`update ${table} set ${field} = now() where id = $1`, [id]]);
    (checked ? lines.unchanged : lines.checked).push(line);
  };

  const pictures = saved.pictures.filter(({ look_id }) => look_id === look.id);
  for (const sha of entry.wrongPictures) {
    const part = `${label}, ${pictureName(sha)}`;
    if (pictures.some(({ sha256 }) => sha256 === sha)) lines.removed.push(part);
    else refused.push(`${part}: Is not saved for this item.`);
  }
  if (entry.wrongPictures.length > 0) steps.push(["delete from reference_pictures where look_id = $1 and sha256 = any($2::text[])", [look.id, entry.wrongPictures]]);

  // The check of the look also confirms its name and its words, so the spelling counts.
  for (const field of ["maker", "model"] as const) {
    if (name![field] !== look[field]) refused.push(`${label}: The ${field} is saved as "${look[field]}", not as written in the file.`);
  }
  if (entry.words ? entry.words !== saved.words?.words : !entry.hasWords && saved.words && !look.checked_at) {
    refused.push(`${label}, words: The words in the file are not the saved ones.`);
  } else if (entry.words && entry.vector && printsDiffer(saved.words!.numbers, entry.vector)) {
    refused.push(`${label}, name fingerprint: Other numbers are saved for these words.`);
  }
  // A checked look needs no pictures in the file. Otherwise every picture and every fact about it must match.
  if ((shas ?? { all: !look.checked_at }).all) {
    for (const { sha256 } of pictures) {
      if (!shas?.read.has(sha256) && !entry.wrongPictures.includes(sha256)) refused.push(`${label}, ${pictureName(sha256)}: Saved, but not in the file.`);
    }
  }
  for (const picture of entry.pictures) {
    const part = `${label}, ${pictureName(picture.sha256)}`;
    const old = pictures.find(({ sha256 }) => sha256 === picture.sha256);
    if (!old) { refused.push(`${part}: Not found in the database.`); continue; }
    for (const field of ["url", "width", "height"] as const) if (old[field] !== picture[field]) refused.push(`${part}: Another ${field} is saved.`);
    if (old.credit !== (picture.credit ?? null)) refused.push(`${part}: Another credit is saved.`);
    if (!old.numbers || printsDiffer(old.numbers, picture.vector)) refused.push(`${part}: Another fingerprint is saved.`);
  }
  confirm("looks", "checked_at", look.id, look.checked_at, label);

  for (const [i, version] of entry.versions.entries()) {
    const old = saved.versions.find(({ details_key }) => details_key === saved.versionKeys[i]);
    if (!old) { refused.push(`${version.label}: Not found in the database.`); continue; }
    const differs = Object.keys(version.details).filter((field) => old.details[field] !== version.details[field]);
    for (const field of differs) refused.push(`${version.label}: The ${field} is saved as "${old.details[field]}", not as written in the file.`);
    confirm("versions", "checked_at", old.id, old.checked_at, version.label);
    for (const price of version.prices) {
      const part = `${version.label}, ${price.condition} price`;
      const oldPrice = old.prices.find(({ condition }) => condition === price.condition);
      if (!oldPrice) refused.push(`${part}: Not found in the database.`);
      else if (!samePrice(oldPrice, price)) refused.push(`${part}: Saved price has different facts.`);
      else confirm("prices", "checked_at", oldPrice.id, oldPrice.checked_at, part);
    }
  }

  // A checker takes out what they could not confirm. That stays unchecked, the report says so, and it stops nothing.
  const leftOut: string[] = [];
  for (const old of saved.versions) {
    const inFile = entry.versions[saved.versionKeys.indexOf(old.details_key)];
    const fields: readonly string[] = categories[look.category as Category].versionBy;
    const part = `${label}, ${fields.flatMap((field) => old.details[field] ?? []).join(" ") || "unknown version"}`;
    const left = [...(inFile || old.checked_at ? [] : [part]), ...old.prices.flatMap((price) =>
      price.checked_at || inFile?.prices.some(({ condition }) => condition === price.condition) ? [] : `${part}, ${price.condition} price`)];
    append(leftOut, left.map((line) => `${line}: Saved, but not in the file, so it stays unchecked.`));
  }

  if (entry.twins) {
    const part = `${label}, twins check`;
    const twins = entry.twins.map((twin, i) => ({ ...twin, ...saved.twins[i]!, outside: saved.outsideTwins.find(({ key }) => key === twin.key) })).filter(({ key }) => key !== saved.own);
    for (const { look: found, sourceUrl, linkWrong, ...twin } of twins) if (!found && !sourceUrl && !linkWrong) refused.push(`${part}: The link of ${nameOf(twin)} is missing.`);
    for (const twin of twins) {
      const old = twin.look ?? twin.outside;
      if (old && nameOf(old) !== nameOf(twin)) refused.push(`${part}: The twin is saved as "${nameOf(old)}", not as written in the file.`);
    }
    const notSaved = twins.some(({ look: found, outside, sourceUrl }) => (found ? !saved.lookTwins.includes(found.id) : !outside || (sourceUrl && outside.source_url !== sourceUrl)));
    const notInFile = saved.lookTwins.filter((id) => !twins.some(({ look: found }) => found?.id === id)).length +
      saved.outsideTwins.filter(({ key }) => !twins.some((twin) => !twin.look && twin.key === key)).length;
    if (notSaved || notInFile > entry.unreadTwins) refused.push(`${part}: Twins in file do not match the twins saved in the database.`);
    confirm("looks", "twins_checked_at", look.id, look.twins_checked_at, part);
  }
  if (!saved.words) entry.recognition.push(`${label}: The app cannot recognise it yet: no name fingerprint.`);
  return { steps, lines, leftOut };
}

/** Marks items, versions, prices and twins as checked when the file matches what is saved. Adds nothing. */
export async function checkItems(db: WritingDb, input: unknown, today: string): Promise<Report> {
  if (!Array.isArray(input)) return notAList();
  const { entries } = await readFile(db, input, today, true);
  const plans = entries.map((entry) => {
    const { label, category, key, saved, whole, refused } = entry;
    if (!key || !saved) return undefined;
    if (saved.look) {
      if (category && saved.look.category !== category) whole.push(`${label}: Saved under category ${saved.look.category}, not ${category}.`);
      return planCheck(entry, saved);
    }
    if (whole.length === 0 && refused.length === 0) whole.push(`${label}: Not found in the database.`);
    return undefined;
  });
  // Every refused entry is known before the first one is confirmed.
  spreadFile(entries);
  for (const [i, entry] of entries.entries()) {
    const plan = plans[i];
    if (!plan) continue;
    try {
      await change(db, entry, plan.steps, plan.lines);
      if (entry.done) append(entry.refused, plan.leftOut);
    } catch (error) {
      entry.whole.push(`${entry.label}: ${errorText(error)}`);
    }
  }
  return combine(entries);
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
