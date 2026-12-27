import { z } from "zod";
import { withoutAddress, type Db } from "../db/client.ts";
import type { Whole } from "../db/whole.ts";
import { storedFingerprint } from "./fingerprint.ts";
import { categories, credit, label as catalogueLabel, lookInput, problemWith, priceInput, linksSplitKey, sourceLink, versionInput, type Category, type PriceInput, type VersionDetails } from "./types.ts";

// A file is saved completely or not at all. First every entry is read without the database (`readEntry`), and everything that
// is wrong with it is listed. Then one transaction works through the file in order, so each question sees what was saved
// before it. One refusal anywhere, and all of it is undone.

/** `leftOut` is what a checker took out of the file. It stays unchecked, and that is no mistake. */
export type Report = Record<"added" | "refreshed" | "checked" | "unchanged" | "removed" | "leftOut" | "refused" | "recognition", string[]>;
const emptyReport = (): Report => ({ added: [], refreshed: [], checked: [], unchanged: [], removed: [], leftOut: [], refused: [], recognition: [] });

/** `key` is the name as the database compares it. */
type Name = { maker: string; model: string; key: string };
type Version = { label: string; place: number; details: VersionDetails; key: string; prices: PriceInput[] };
type Picture = { url: string; credit?: string | undefined; sha256: string; width: number; height: number; vector: string };
type Twin = Name & { label: string; sourceUrl?: string | undefined };

/** One entry of the file, with only those parts in it that are right, and everything that is wrong with it. */
type Entry = {
  label: string;
  /** Its number in the file, for what must not be repeated. */
  place: number;
  category?: Category | undefined;
  name?: Name;
  different: string[];
  versions: Version[];
  pictures?: Picture[];
  twins: Twin[] | null;
  wrongPictures: string[];
  words?: string;
  vector?: string;
  refused: string[];
};

type SavedLook = Pick<Name, "maker" | "model"> & { id: number; category: string; checked_at: string | null; twins_checked_at: string | null };
type SavedPrice = Record<string, unknown> & { id: number; condition: string; priced_on: string; checked_at: string | null };
type SavedVersion = { id: number; details: VersionDetails; details_key: string; checked_at: string | null; prices: SavedPrice[] };
type SavedPicture = { id: number; look_id: number; url: string; credit: string | null; sha256: string; width: number; height: number; numbers: string | null };
/** Everything the decisions about an entry rest on, read in one question. */
type Saved = {
  look: SavedLook | null;
  similar: string[];
  versions: SavedVersion[];
  pictures: SavedPicture[]; // those of the item, and those of others with a number that stands in the file
  words: { words: string; numbers: string } | null;
  lookTwins: number[];
  outsideTwins: (Name & { source_url: string })[];
  twins: (Name & { id: number })[]; // the twins in the file that have an entry
};

/**
 * The one lock every save takes first, so only one file is saved at a time and nothing changes under it. Only this tool
 * writes these tables today. Any other code that writes to them later must take the same lock first in its transaction:
 * `select pg_advisory_xact_lock(CATALOGUE_LOCK)`.
 */
export const CATALOGUE_LOCK = 7003003;
const NOTHING = "Nothing was saved. Correct these and run the file again.";
const TWICE = "Appears twice in this item.";
const SHOWN_REFUSALS = 20;
/** No entry has more fields than this, only a list in one can. */
const SHOWN_ISSUES = 40;
/** Fingerprints count as the same up to this cosine distance. */
const SAME_PRINT = 0.001;

/** Only these two go to the database, because they passed their check. The label of a twin repeats what the file says. */
const bareName = ({ maker, model }: Name) => ({ maker, model });
const nameOf = ({ maker, model }: Pick<Name, "maker" | "model">) => `${maker} ${model}`;
const plain = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
/** Whether a line is this name, or this name and a comma and more, however it is spaced or capitalised. "S24+" and "S24 Ultra" are not "S24". */
const beginsWith = (line: string, name: string) => plain(line) === plain(name) || plain(line).startsWith(`${plain(name)},`);
const errorText = (error: unknown) => withoutAddress(error instanceof Error ? error.message : "Database error").replace(/\.?$/, ".");
/** Enough to find a picture in the file again. */
const pictureName = (sha256: string) => `picture ${sha256.slice(0, 8)}`;

// Step one: what the file says, without the database.

type Issue = z.core.$ZodIssue;
/** The details that versions of some category have. In another category they are unknown, but they are our own words. */
const OUR_DETAILS = new Set<string>(Object.values(categories).flatMap(({ versionBy }) => versionBy));
/** Everything that is wrong, each with the name of its field. */
function sentence(issues: Issue[]): string {
  const lines = issues.slice(0, SHOWN_ISSUES).map((issue) => {
    // The name of an unknown field is text from the file too, and may be anything, so only its place is told.
    const message = issue.code === "unrecognized_keys" && !issue.keys.every((key) => OUR_DETAILS.has(key)) ? "Unrecognized key" : issue.message;
    return issue.path.length ? `${issue.path.join(".")} ${message}` : message;
  });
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
const twinFields = z.strictObject({ maker: anything, model: anything, sourceUrl: sourceLink.optional() });
const pictureFields = z.strictObject({ url: sourceLink, credit: credit(200).optional(), sha256: sha256Schema, width: side, height: side, fingerprint: anything });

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
  return both.data ? { name: { maker: both.data.maker, model: both.data.model, key: "" }, issues } : { issues: issues.length > 0 ? issues : both.error.issues };
}

/** Version fields with a fixed format stay out (docs/decisions/0005): two side by side can look like a phone number, and "2020 TRD Off-Road" like an address. */
const FIXED_FIELDS = ["mileage", "size", "storage", "memory", "year"];
/** Half a phone number in the model and half in the version is still a phone number. */
function togetherProblem({ maker, model }: Pick<Name, "maker" | "model">, details: VersionDetails): string | undefined {
  const free = Object.entries(details).filter(([field]) => !FIXED_FIELDS.includes(field)).map(([, value]) => value);
  return problemWith(maker, model, ...free);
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
  return { category, today, rules, fields: z.strictObject({ ...rules.shape, sourceUrl: sourceLink, moreSourceUrls: z.array(sourceLink).max(20).default([]) }) };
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
  const readable = given.flatMap((link) => sourceLink.safeParse(link).data ?? []);
  // The rules look only at the site of a link. One of each is enough, and every site is checked in batches that fit the limit.
  const links = [...new Map(readable.map((link) => [new URL(link).hostname, link])).values()];
  const groups = links.length > 18 ? Array.from({ length: Math.ceil(links.length / 18) }, (_, i) => links.slice(i * 18, (i + 1) * 18)) : [links];
  // Links that stand in for unreadable ones must be of sites that the file does not name itself.
  let free = 0;
  while (readable.some((link) => new URL(link).hostname.includes(`-${free}.invalid`))) free += 1;
  const standIn = (name: string) => `https://${name}-${free}.invalid/`;
  const lowest = categories[category ?? "other"].dollars[0] * 100;
  const bases = values.basis ? [values.basis] : values.condition === "new" ? ["retail"] : values.condition ? ["listings", "guides"] : ["retail", "listings", "guides"];
  const kindestFor = (chunk: string[], i: number) => ({
    currency: "USD", sourceName: "Unknown", evidenceCount: 1_000_000, provider: "auto.dev", pricedOn: today, sourceUrl: standIn("one"),
    moreSourceUrls: i === 0 && given.length > 0 && readable.length === given.length ? chunk : [...chunk, standIn("two"), standIn("three")],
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

/** Reads one entry and lists everything that is wrong with it. */
function readEntry(raw: unknown, index: number, today: string, checking: boolean): Entry {
  const { values, issues } = readFields(itemFields, raw);
  const { name, issues: nameIssues } = isObject(raw) ? readName(raw) : { issues: [] };
  // A refused name may be refused because it is private, so the report gives only its place in the file.
  const label = name ? nameOf(name) : `Item ${index + 1}`;
  const { category } = values;
  const entry: Entry = { label, place: index + 1, category, different: [], versions: [], twins: values.twins ? [] : null, wrongPictures: [], refused: [] };
  if (name) entry.name = name;
  const wrong = [...issues, ...nameIssues];
  if (wrong.length > 0) entry.refused.push(`${label}: ${sentence(wrong)}`);
  if (!isObject(raw)) return entry;
  const refuse = (part: string, reason: string) => entry.refused.push(`${label}, ${part}: ${reason}`);

  const rules = priceRules(category, today);
  for (const [i, rawVersion] of (values.versions ?? []).entries()) {
    const version = readFields(versionFields, rawVersion);
    let part = `version ${i + 1} of the file`;
    if (version.issues.length > 0) refuse(part, sentence(version.issues));
    // Without a known category there are no rules for the details.
    const details = category && version.values.details ? versionInput(category).safeParse(version.values.details) : undefined;
    if (details?.error) refuse(part, sentence(details.error.issues));
    const problem = name && details?.data && togetherProblem(name, details.data);
    if (problem) refuse(part, `maker, model and version together ${problem}.`);
    const right = problem ? undefined : details?.data;
    if (right) part = Object.values(right).join(" ") || "unknown version";
    const prices: PriceInput[] = [];
    const seen = new Set<string>();
    for (const rawPrice of version.values.prices ?? []) {
      const { condition, price, issues } = readPrice(rawPrice, rules);
      if (issues.length > 0) refuse(`${part}, price`, sentence(issues));
      if (condition && seen.has(condition)) refuse(`${part}, ${condition} price`, TWICE);
      if (condition) seen.add(condition);
      if (price) prices.push(price);
    }
    if (right) entry.versions.push({ place: i + 1, label: `${label}, ${part}`, details: right, key: "", prices });
  }

  const shas = new Set<string>();
  if (values.pictures) entry.pictures = [];
  for (const [i, rawPicture] of (values.pictures ?? []).entries()) {
    const { values: picture, issues } = readFields(pictureFields, rawPicture);
    const { sha256 } = picture;
    const part = sha256 ? pictureName(sha256) : `picture ${i + 1} of the file`;
    if (issues.length > 0) refuse(part, sentence(issues));
    if (linksSplitKey([picture.url], [picture.credit])) refuse(part, "the link and the credit together have a password or a key in them");
    const { vector, problem } = readNumbers(picture.fingerprint);
    if (problem && isObject(rawPicture)) refuse(part, `fingerprint ${problem}`);
    if (!sha256) continue;
    if (shas.has(sha256)) refuse(part, TWICE);
    else if (issues.length === 0 && vector) entry.pictures!.push({ ...(picture as Required<typeof picture>), vector });
    shas.add(sha256);
  }

  for (const [i, rawTwin] of (values.twins ?? []).entries()) {
    const twin = readFields(twinFields, rawTwin);
    const { name, issues } = isObject(rawTwin) ? readName(rawTwin) : { issues: [] };
    const part = `twin ${name ? nameOf(name) : `${i + 1} of the file`}`;
    const wrong = [...twin.issues, ...issues];
    if (wrong.length > 0) refuse(part, sentence(wrong));
    if (name && linksSplitKey([twin.values.sourceUrl], [name.maker, name.model])) {
      refuse(`twin ${i + 1} of the file`, "the link and the name together have a password or a key in them");
      continue;
    }
    if (name) entry.twins!.push({ ...name, label: `${label}, ${part}`, sourceUrl: twin.values.sourceUrl });
  }

  for (const other of values.different ?? []) {
    const read = z.string().min(1).safeParse(other);
    if (read.data) entry.different.push(read.data);
    else refuse("different", sentence(read.error!.issues));
  }

  if (!checking && values.wrongPictures?.length) refuse("wrongPictures", "Only used with check.");
  for (const sha of values.wrongPictures ?? []) {
    const read = sha256Schema.safeParse(sha);
    if (read.error) { refuse("wrongPictures", sentence(read.error.issues)); continue; }
    if (entry.wrongPictures.includes(read.data)) { refuse(pictureName(read.data), "Appears twice in wrongPictures."); continue; }
    if (shas.has(read.data)) refuse(pictureName(read.data), "Listed in both pictures and wrongPictures.");
    entry.wrongPictures.push(read.data);
  }

  const { words, nameFingerprint } = raw;
  if (words !== undefined || nameFingerprint !== undefined) {
    const part = "name fingerprint";
    if (words === undefined || nameFingerprint === undefined) refuse(part, "words and nameFingerprint go together.");
    const line = wordsInput.safeParse(words);
    if (words !== undefined && line.error) refuse(part, `words ${sentence(line.error.issues)}`);
    if (line.data && entry.name) {
      // The numbers belong to the words in the file, so those must be the ones that are saved. Only spaces make no difference to the model.
      const bare = (text: unknown) => String(text).replace(/\s+/g, "");
      if (bare(line.data) !== bare(words)) refuse(part, `words must be written as "${line.data}", and nameFingerprint made from that.`);
      else if (beginsWith(line.data, label)) entry.words = line.data;
      else refuse(part, `words must be "${label}", or begin with it and a comma.`);
    }
    const { vector, problem } = readNumbers(nameFingerprint);
    if (nameFingerprint !== undefined && problem) refuse(part, `nameFingerprint ${problem}`);
    if (vector) entry.vector = vector;
  }
  return entry;
}

// Step two: inside the transaction.

/** Asks for the keys of all names and versions at once, then finds what stands twice in an item or in the file, however it is spelled. */
async function findTwice(db: Db, entries: Entry[]) {
  const names = entries.flatMap(({ name, twins }) => [...(name ? [name] : []), ...(twins ?? [])]);
  const versions = entries.flatMap((entry) => entry.versions);
  const [keys] = await db.query<{ names: string[]; versions: string[] }>(`
    select array(select name_key(n ->> 'maker') || ' ' || name_key(n ->> 'model') from jsonb_array_elements($1::text::jsonb) with ordinality t(n, place) order by place) as names,
      array(select version_key(d) from jsonb_array_elements($2::text::jsonb) with ordinality t(d, place) order by place) as versions`,
  [JSON.stringify(names.map(bareName)), JSON.stringify(versions.map(({ details }) => details))]);
  for (const [i, name] of names.entries()) name.key = keys!.names[i]!;
  for (const [i, version] of versions.entries()) version.key = keys!.versions[i]!;

  const places = new Map<string, number[]>();
  for (const [index, { name, twins, versions, refused }] of entries.entries()) {
    const seen = new Set<string>();
    for (const { label, key } of versions) {
      if (seen.has(key)) refused.push(`${label}: ${TWICE}`);
      seen.add(key);
    }
    seen.clear();
    for (const { label, key } of twins ?? []) {
      if (key === name?.key) refused.push(`${label}: An item cannot be its own twin.`);
      else if (seen.has(key)) refused.push(`${label}: ${TWICE}`);
      seen.add(key);
    }
    if (!name) continue;
    if (!places.has(name.key)) places.set(name.key, []);
    places.get(name.key)!.push(index + 1);
  }
  // Two entries for one item could contradict each other, and then their order would decide.
  for (const { label, name, refused } of entries) {
    const same = places.get(name?.key ?? "") ?? [];
    const [last, ...more] = [same.length > SHOWN_REFUSALS ? `${same.length - SHOWN_REFUSALS} more` : same.at(-1), ...same.slice(0, Math.min(SHOWN_REFUSALS, same.length - 1))];
    if (same.length > 1) refused.unshift(`${label}: This item stands twice in this file (entries ${more.join(", ")} and ${last}).`);
  }
  return new Set(places.keys());
}

/** Works on one entry. An error or a refusal undoes only that, so the next entry is still looked at. */
async function attempt(db: Db, entry: Entry, work: () => Promise<void>) {
  if (entry.refused.length > 0) return;
  try {
    await db.query("savepoint entry");
    await work();
    if (entry.refused.length === 0) await db.query("release savepoint entry");
  } catch (error) {
    entry.refused.unshift(`${entry.label}: ${errorText(error)}`);
  }
  if (entry.refused.length > 0) await db.query("rollback to savepoint entry").catch(() => {}); // the refusal undoes the whole file anyway
}

/** Asks once for everything that is saved about an entry. */
async function load(db: Db, { name, pictures, twins }: Entry): Promise<Saved> {
  const [row] = await db.query<{ saved: Saved }>(`
    with me as (select * from looks where maker_key = name_key($1) and model_key = name_key($2))
    select jsonb_build_object(
      'look', (select to_jsonb(me) from me),
      'similar', (select coalesce(jsonb_agg(s.maker || ' ' || s.model order by s.look_id), '[]') from similar_looks($1, $2) s),
      'versions', (select coalesce(jsonb_agg(to_jsonb(v) || jsonb_build_object('prices',
          (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from prices p where p.version_id = v.id)) order by v.id), '[]')
        from versions v where v.look_id in (select id from me)),
      'pictures', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('numbers',
          (select f.numbers::text from fingerprints_models_1 f where f.picture_id = r.id)) order by r.id), '[]')
        from reference_pictures r where r.look_id in (select id from me) or r.sha256 = any($3::text[])),
      'words', (select jsonb_build_object('words', n.words, 'numbers', n.numbers::text) from name_fingerprints_models_1 n where n.look_id in (select id from me)),
      'lookTwins', (select coalesce(jsonb_agg(t.look_id + t.twin_id - me.id), '[]') from look_twins t join me on me.id in (t.look_id, t.twin_id)),
      'outsideTwins', (select coalesce(jsonb_agg(to_jsonb(o) || jsonb_build_object('key', o.maker_key || ' ' || o.model_key)), '[]')
        from outside_twins o where o.look_id in (select id from me)),
      'twins', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'maker', l.maker, 'model', l.model, 'key', l.maker_key || ' ' || l.model_key)), '[]')
        from jsonb_array_elements($4::text::jsonb) t join looks l on l.maker_key = name_key(t ->> 'maker') and l.model_key = name_key(t ->> 'model'))
    ) as saved`, [name!.maker, name!.model, (pictures ?? []).map(({ sha256 }) => sha256), JSON.stringify((twins ?? []).map(bareName))]);
  // The database's own numbers are checked by `parsers`, but not those inside such an answer.
  if (hasTooLarge(row!.saved)) throw new Error("A number in the database is too large to read exactly");
  return row!.saved;
}

/** Whether a whole number in here is too large for JavaScript, so two IDs could look like one. */
const hasTooLarge = (value: unknown): boolean =>
  typeof value === "number" ? Number.isInteger(value) && !Number.isSafeInteger(value) : typeof value === "object" && value !== null && Object.values(value).some(hasTooLarge);

/** Saves one row. With "id" as the last word it gives back the ID. */
async function insert(db: Db, table: string, row: Record<string, unknown>, back: "id" | "null" = "null"): Promise<number> {
  const fields = Object.keys(row);
  const [saved] = await db.query<{ id: number }>(`insert into ${table} (${fields.join(", ")}) values (${fields.map((_, i) => `$${i + 1}`).join(", ")}) returning ${back} as id`, Object.values(row));
  return saved!.id;
}

/** A price as the database keeps it. */
const priceRow = (price: PriceInput) => ({
  condition: price.condition, low_cents: price.lowCents, high_cents: price.highCents, basis: price.basis, evidence_count: price.evidenceCount,
  source_url: price.sourceUrl, source_name: price.sourceName, source_credit: price.sourceCredit ?? null, more_source_urls: price.moreSourceUrls,
  provider: price.provider, priced_on: price.pricedOn,
});
const samePrice = (saved: SavedPrice, price: PriceInput) => Object.entries(priceRow(price)).every(([field, value]) => JSON.stringify(saved[field]) === JSON.stringify(value));

/** Whether two fingerprints are of different things. What is saved may be up to 0.001 longer or shorter than 1, so the lengths count too. */
function printsDiffer(saved: string, vector: string): boolean {
  const [a, b] = [JSON.parse(saved), JSON.parse(vector)] as [number[], number[]];
  const distance = 1 - a.reduce((sum, number, i) => sum + number * b[i]!, 0) / (Math.hypot(...a) * Math.hypot(...b));
  return distance > SAME_PRINT + 1e-7; // the database keeps about seven digits of each number
}

/** The saved look, unless it is another kind of thing than the file says, or its name and a version of the file make something private together. */
function sameLook({ look }: Saved, entry: Entry) {
  const { label, category, refused, versions } = entry;
  if (look && look.category !== category) refused.push(`${label}: Saved under category ${look.category}, not ${category}.`);
  // The name that is saved stays, also when the file spells it differently, so that is the one a version goes with. Both may be private together, so the report only says where they stand.
  const together = look ? versions.flatMap(({ details, place }) => togetherProblem(look, details) ? [`Item ${entry.place}, version ${place} of the file: The saved name of this item and this version together ${togetherProblem(look, details)}.`] : []) : [];
  if (together.length > 0) refused.splice(0, refused.length, ...together);
  return look;
}

/** Saves an item with its versions, prices, pictures and name fingerprint, and gives back what the app lacks to recognise it. */
async function saveItem(db: Db, entry: Entry, report: Report): Promise<string[]> {
  const { label, refused, words, vector, pictures = [] } = entry;
  const { maker, model } = entry.name!;
  const saved = await load(db, entry);
  const look = sameLook(saved, entry);
  if (refused.length > 0) return [];
  const allowed = new Set(entry.different.map(plain));
  const unlisted = look ? [] : saved.similar.filter((name) => !allowed.has(plain(name)));
  if (unlisted.length > 0) refused.push(`${label}: Similar items already exist: ${unlisted.join(", ")}.`);

  (look ? report.unchanged : report.added).push(label);
  const id = look?.id ?? await insert(db, "looks", { category: entry.category, maker, model }, "id");

  for (const version of entry.versions) {
    const old = saved.versions.find(({ details_key }) => details_key === version.key);
    (old ? report.unchanged : report.added).push(version.label);
    const versionId = old?.id ?? await insert(db, "versions", { look_id: id, details: version.details }, "id");
    for (const price of version.prices) {
      const part = `${version.label}, ${price.condition} price`;
      const oldPrice = old?.prices.find(({ condition }) => condition === price.condition);
      if (oldPrice && samePrice(oldPrice, price)) { report.unchanged.push(part); continue; }
      if (oldPrice && price.pricedOn <= oldPrice.priced_on) { refused.push(`${part}: An existing price has the same or a newer date with different facts.`); continue; }
      if (oldPrice) await db.query("delete from prices where id = $1", [oldPrice.id]);
      await insert(db, "prices", { version_id: versionId, ...priceRow(price) });
      (oldPrice ? report.refreshed : report.added).push(part);
    }
  }

  let recheck = false; // whether what the check of the item confirmed has changed
  for (const { sha256, url, credit, width, height, vector } of pictures) {
    const part = `${label}, ${pictureName(sha256)}`;
    const old = saved.pictures.find((other) => other.sha256 === sha256);
    if (old && old.look_id !== id) { refused.push(`${part}: This picture is already used by another item.`); continue; }
    if (old && (old.width !== width || old.height !== height || (old.numbers && printsDiffer(old.numbers, vector)))) {
      refused.push(`${part}: Different size or fingerprint for the same picture. Name it in wrongPictures with check first, then add it again.`);
      continue;
    }
    const by = credit ?? old?.credit ?? null; // a saved credit is never lost
    if (linksSplitKey([url], [by])) { refused.push(`${part}: The link and the saved credit together have a password or a key in them.`); continue; }
    const moved = old && (old.url !== url || old.credit !== by);
    if (old?.numbers && !moved) { report.unchanged.push(part); continue; }
    if (old) await db.query("delete from reference_pictures where id = $1", [old.id]);
    const picture = await insert(db, "reference_pictures", { look_id: id, url, credit: by, sha256, width, height }, "id");
    await insert(db, "fingerprints_models_1", { picture_id: picture, numbers: vector });
    (moved ? report.refreshed : report.added).push(part);
    recheck = true;
  }

  const part = `${label}, name fingerprint`;
  if (words && saved.words) {
    if (saved.words.words !== words) refused.push(`${part}: Other words are saved for this item, and what is saved never changes.`);
    else if (printsDiffer(saved.words.numbers, vector!)) refused.push(`${part}: Other numbers are saved for these words, and what is saved never changes.`);
    else report.unchanged.push(part);
  } else if (words && look && nameOf(look) !== label) refused.push(`${part}: This item is saved as "${nameOf(look)}". Write its name and words like that.`);
  else if (words) {
    await insert(db, "name_fingerprints_models_1", { look_id: id, words, numbers: vector });
    report.added.push(part);
    recheck = true;
  }
  if (recheck) await db.query("update looks set checked_at = null, twins_checked_at = null where id = $1", [id]);

  const price = [...entry.versions, ...saved.versions].some(({ prices }) => prices.length > 0);
  return [pictures.length > 0 || saved.pictures.some(({ numbers }) => numbers) ? "" : "no picture", words || saved.words ? "" : "no name fingerprint", price ? "" : "no price"].filter(Boolean);
}

/** Saves the twins of an item. All items of the file are saved by now, so one that has no entry has none in the file either. */
async function saveTwins(db: Db, entry: Entry, inFile: Set<string>, report: Report) {
  const saved = await load(db, entry);
  const { id } = saved.look!;
  for (const { label, maker, model, key, sourceUrl } of entry.twins!) {
    const look = saved.twins.find((other) => other.key === key);
    if (look) {
      const pair = [id, look.id].sort((a, b) => a - b);
      const old = saved.lookTwins.includes(look.id);
      (old ? report.unchanged : report.added).push(label);
      if (!old) await insert(db, "look_twins", { look_id: pair[0], twin_id: pair[1] });
      // Neither still counts as "looks like nothing else", and neither is outside for the other.
      if (!old) await db.query("update looks set twins_checked_at = null where id in ($1, $2)", pair);
      await db.query(`delete from outside_twins o using looks l where o.look_id in ($1, $2) and l.id in ($1, $2) and o.look_id <> l.id
        and o.maker_key = l.maker_key and o.model_key = l.model_key`, pair);
      continue;
    }
    if (inFile.has(key)) continue; // its own entry is refused, and the report says why
    if (!sourceUrl) { entry.refused.push(`${label}: An outside twin needs a source link.`); continue; }
    const old = saved.outsideTwins.find((other) => other.key === key);
    if (old && old.source_url !== sourceUrl) { entry.refused.push(`${label}: Saved outside twin has a different source link.`); continue; }
    (old ? report.unchanged : report.added).push(label);
    if (old) continue;
    await insert(db, "outside_twins", { look_id: id, maker, model, source_url: sourceUrl });
    await db.query("update looks set twins_checked_at = null where id = $1", [id]);
  }
}

/** Confirms what is in the file and saved with exactly the same facts, and lists what the file leaves out. Adds nothing. */
async function checkItem(db: Db, entry: Entry, report: Report) {
  const { label, name, refused, words, vector } = entry;
  const saved = await load(db, entry);
  const look = sameLook(saved, entry);
  if (!look) refused.push(`${label}: Not found in the database.`);
  if (!look || refused.length > 0) return;
  const confirm = async (table: string, field: string, id: number, checked: string | null, line: string) => {
    if (!checked) await db.query(`update ${table} set ${field} = now() where id = $1`, [id]);
    (checked ? report.unchanged : report.checked).push(line);
  };

  const pictures = saved.pictures.filter(({ look_id }) => look_id === look.id);
  for (const sha of entry.wrongPictures) {
    const part = `${label}, ${pictureName(sha)}`;
    if (pictures.some(({ sha256 }) => sha256 === sha)) report.removed.push(part);
    else refused.push(`${part}: Is not saved for this item. If an earlier run removed it, take it out of wrongPictures.`);
  }
  if (entry.wrongPictures.length > 0) await db.query("delete from reference_pictures where look_id = $1 and sha256 = any($2::text[])", [look.id, entry.wrongPictures]);

  // The check of the look also confirms its name and its words, so the spelling counts.
  for (const field of ["maker", "model"] as const) {
    if (name![field] !== look[field]) refused.push(`${label}: The ${field} is saved as "${look[field]}", not as written in the file.`);
  }
  if (words ? words !== saved.words?.words : saved.words && !look.checked_at) refused.push(`${label}, words: The words in the file are not the saved ones.`);
  else if (words && printsDiffer(saved.words!.numbers, vector!)) refused.push(`${label}, name fingerprint: Other numbers are saved for these words.`);
  // A checked look needs no pictures in the file. Otherwise every picture and every fact about it must match.
  if (entry.pictures || !look.checked_at) {
    const known = new Set([...(entry.pictures ?? []).map(({ sha256 }) => sha256), ...entry.wrongPictures]);
    for (const { sha256 } of pictures) if (!known.has(sha256)) refused.push(`${label}, ${pictureName(sha256)}: Saved, but not in the file.`);
  }
  for (const picture of entry.pictures ?? []) {
    const part = `${label}, ${pictureName(picture.sha256)}`;
    const old = pictures.find(({ sha256 }) => sha256 === picture.sha256);
    if (!old) { refused.push(`${part}: Not found in the database.`); continue; }
    for (const field of ["url", "width", "height"] as const) if (old[field] !== picture[field]) refused.push(`${part}: Another ${field} is saved.`);
    if (old.credit !== (picture.credit ?? null)) refused.push(`${part}: Another credit is saved.`);
    if (!old.numbers || printsDiffer(old.numbers, picture.vector)) refused.push(`${part}: Another fingerprint is saved.`);
  }
  await confirm("looks", "checked_at", look.id, look.checked_at, label);

  for (const version of entry.versions) {
    const old = saved.versions.find(({ details_key }) => details_key === version.key);
    if (!old) { refused.push(`${version.label}: Not found in the database.`); continue; }
    const differs = Object.keys(version.details).filter((field) => old.details[field] !== version.details[field]);
    for (const field of differs) refused.push(`${version.label}: The ${field} is saved as "${old.details[field]}", not as written in the file.`);
    await confirm("versions", "checked_at", old.id, old.checked_at, version.label);
    for (const price of version.prices) {
      const part = `${version.label}, ${price.condition} price`;
      const oldPrice = old.prices.find(({ condition }) => condition === price.condition);
      if (!oldPrice) refused.push(`${part}: Not found in the database.`);
      else if (!samePrice(oldPrice, price)) refused.push(`${part}: Saved price has different facts.`);
      else await confirm("prices", "checked_at", oldPrice.id, oldPrice.checked_at, part);
    }
  }

  // A checker takes out what they could not confirm. That stays unchecked, the report says so, and it stops nothing.
  for (const old of saved.versions) {
    const inFile = entry.versions.find(({ key }) => key === old.details_key);
    const fields: readonly string[] = categories[look.category as Category].versionBy;
    const part = `${label}, ${fields.flatMap((field) => old.details[field] ?? []).join(" ") || "unknown version"}`;
    const leave = (line: string) => report.leftOut.push(`${line}: Saved, but not in the file, so it stays unchecked.`);
    if (!inFile && !old.checked_at) leave(part);
    for (const { condition, checked_at } of old.prices) {
      if (!checked_at && !inFile?.prices.some((price) => price.condition === condition)) leave(`${part}, ${condition} price`);
    }
  }

  if (entry.twins) {
    const part = `${label}, twins check`;
    let same = saved.lookTwins.length + saved.outsideTwins.length === entry.twins.length;
    for (const twin of entry.twins) {
      const found = saved.twins.find(({ key }) => key === twin.key);
      const outside = saved.outsideTwins.find(({ key }) => key === twin.key);
      const old = found ?? outside;
      if (!found && !twin.sourceUrl) refused.push(`${part}: The link of ${nameOf(twin)} is missing.`);
      else if (found ? !saved.lookTwins.includes(found.id) : outside?.source_url !== twin.sourceUrl) same = false;
      if (old && nameOf(old) !== nameOf(twin)) refused.push(`${part}: The twin is saved as "${nameOf(old)}", not as written in the file.`);
    }
    if (!same) refused.push(`${part}: Twins in file do not match the twins saved in the database.`);
    await confirm("looks", "twins_checked_at", look.id, look.twins_checked_at, part);
  }
  if (!saved.words) report.recognition.push(`${label}: The app cannot recognise it yet: no name fingerprint.`);
}

/** Runs the whole file in one transaction, and makes the report of it. */
async function runFile(whole: Whole, input: unknown, today: string, checking: boolean, work: (db: Db, entries: Entry[], report: Report, inFile: Set<string>) => Promise<void>): Promise<Report> {
  const report = emptyReport();
  const refusedFile = (lines: string[]): Report => ({ ...emptyReport(), refused: lines });
  if (!Array.isArray(input)) return refusedFile([NOTHING, "File: Expected a list of items."]);
  const entries = Array.from(input, (raw: unknown, index) => readEntry(raw, index, today, checking)); // also names a gap in the list
  const isRight = () => entries.every(({ refused }) => refused.length === 0);
  const wrong = [NOTHING];
  let ending = false;
  try {
    await whole(async (db) => {
      await db.query("select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]);
      await work(db, entries, report, await findTwice(db, entries));
      ending = isRight();
      return { keep: ending, result: null };
    });
  } catch (error) {
    if (ending) return refusedFile([`File: It is not known whether this file was saved: ${errorText(error)} Run it again. That is safe, because what is saved already stays as it is.`]);
    wrong.push(`File: ${errorText(error)}`);
  }
  if (ending) return report;
  for (const { label, refused } of entries) {
    for (const line of refused.slice(0, SHOWN_REFUSALS)) wrong.push(line);
    if (refused.length > SHOWN_REFUSALS) wrong.push(`${label}: And ${refused.length - SHOWN_REFUSALS} more refusals.`);
  }
  return refusedFile(wrong);
}

/** Saves items, versions, prices, pictures, fingerprints and twins as not checked yet: the whole file, or nothing. */
export const addItems = (whole: Whole, input: unknown, today: string): Promise<Report> => runFile(whole, input, today, false, async (db, entries, report, inFile) => {
  for (const entry of entries) {
    await attempt(db, entry, async () => {
      const lacks = await saveItem(db, entry, report);
      if (lacks.length > 0) report.recognition.push(`${entry.label}: ${lacks.join(", ")}.`);
    });
  }
  if (entries.length > 0) report.recognition.unshift(`The app could recognise ${entries.length - report.recognition.length} of ${entries.length} items once they are checked.`);
  for (const entry of entries) if (entry.twins?.length) await attempt(db, entry, () => saveTwins(db, entry, inFile, report));
});

/** Marks items, versions, prices and twins as checked when the file matches what is saved: the whole file, or nothing. */
export const checkItems = (whole: Whole, input: unknown, today: string): Promise<Report> => runFile(whole, input, today, true, async (db, entries, report) => {
  for (const entry of entries) await attempt(db, entry, () => checkItem(db, entry, report));
});

/** One line of the report stays one line, whatever the file says, so nothing in it can look like a part of the report. */
const oneLine = (text: string) => withoutAddress(text.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " "));

export function formatReport(report: Report): string {
  const sections: [string, string[]][] = [
    ["Added", report.added], ["Refreshed", report.refreshed], ["Checked", report.checked], ["Unchanged", report.unchanged],
    ["Removed", report.removed], ["Left out", report.leftOut], ["Refused", report.refused], ["Recognition", report.recognition],
  ];
  return sections
    .filter(([, entries]) => entries.length > 0)
    .map(([title, entries]) => `${title} (${entries.length}):\n${entries.map((entry) => `  - ${oneLine(entry)}`).join("\n")}`)
    .join("\n\n");
}
