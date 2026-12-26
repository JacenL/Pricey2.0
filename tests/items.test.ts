import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { lookInput, webLink, type Category } from "@/catalogue/types";
import { testDb } from "./test-db";

const expectedCategories: Category[] = [
  "phone",
  "laptop",
  "tablet",
  "keyboard",
  "headphones",
  "console",
  "camera",
  "watch",
  "sneaker",
  "car",
];

const itemsDir = join(process.cwd(), "data/items");

interface TwinEntry {
  maker: string;
  model: string;
  tell: string;
}

interface ItemEntry {
  maker: string;
  model: string;
  year: number;
  twins: TwinEntry[] | null;
  noTwinsSource?: string;
}

function hasExactKeys(value: unknown, expected: string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  const target = [...expected].sort();
  return keys.length === target.length && keys.every((key, i) => key === target[i]);
}

function readCategoryItems(category: Category): ItemEntry[] {
  const filePath = join(itemsDir, `${category}.json`);
  const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(`${category}.json must be a JSON array`);
  return parsed as ItemEntry[];
}

describe("data/items catalogue lists", () => {
  let keyOf: (value: string) => string;
  const allItemsByCategory = new Map<Category, ItemEntry[]>();

  beforeAll(async () => {
    const db = await testDb();
    const files = readdirSync(itemsDir).filter((file) => file.endsWith(".json")).sort();
    expect(files).toEqual(expectedCategories.map((c) => `${c}.json`).sort());

    const strings = new Set<string>();
    for (const category of expectedCategories) {
      const items = readCategoryItems(category);
      allItemsByCategory.set(category, items);
      for (const item of items) {
        if (typeof item.maker === "string") strings.add(item.maker);
        if (typeof item.model === "string") strings.add(item.model);
        if (Array.isArray(item.twins)) {
          for (const twin of item.twins) {
            if (typeof twin.maker === "string") strings.add(twin.maker);
            if (typeof twin.model === "string") strings.add(twin.model);
          }
        }
      }
    }

    const list = [...strings];
    const rows = await db.query<{ raw: string; key: string }>(
      "select raw, public.name_key(raw) as key from unnest($1::text[]) as raw",
      [list],
    );
    const map = new Map<string, string>();
    for (const row of rows) map.set(row.raw, row.key);
    keyOf = (value: string) => map.get(value) ?? "";
  });

  it("validates fields, years, lookInput, and twin shape for every category", () => {
    const errors: string[] = [];

    for (const category of expectedCategories) {
      const items = allItemsByCategory.get(category) ?? [];
      if (items.length === 0) {
        errors.push(`${category}: file is empty`);
        continue;
      }

      for (const [i, item] of items.entries()) {
        const where = `${category}[${i}] (${String(item.maker)} ${String(item.model)})`;

        const keys = ["maker", "model", "year", "twins", ...("noTwinsSource" in item ? ["noTwinsSource"] : [])];
        if (!hasExactKeys(item, keys)) {
          errors.push(`${where}: must have exact keys maker, model, year, twins (and noTwinsSource for an empty list)`);
          continue;
        }

        if (typeof item.year !== "number" || !Number.isInteger(item.year) || item.year < 1900 || item.year > 2026) {
          errors.push(`${where}: year must be an integer from 1900 to 2026, got ${String(item.year)}`);
        }

        const parsed = lookInput.safeParse({ category, maker: item.maker, model: item.model });
        if (!parsed.success) {
          errors.push(`${where}: lookInput failed: ${parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
        }

        if (item.twins === null) continue;
        if (!Array.isArray(item.twins)) {
          errors.push(`${where}: twins must be an array or null`);
          continue;
        }

        const itemKey = `${keyOf(item.maker)}\0${keyOf(item.model)}`;
        const seenTwins = new Set<string>();
        for (const [j, twin] of item.twins.entries()) {
          const twinWhere = `${where}.twins[${j}]`;
          if (!hasExactKeys(twin, ["maker", "model", "tell"])) {
            errors.push(`${twinWhere}: must have exact keys maker, model, tell`);
            continue;
          }
          const twinParsed = lookInput.safeParse({ category, maker: twin.maker, model: twin.model });
          if (!twinParsed.success) {
            errors.push(`${twinWhere}: lookInput failed: ${twinParsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
          }
          if (typeof twin.tell !== "string" || twin.tell.trim().length === 0 || twin.tell.length > 100) {
            errors.push(`${twinWhere}: tell must be 1 to 100 chars, got length ${typeof twin.tell === "string" ? twin.tell.length : typeof twin.tell}`);
          }
          const twinKey = `${keyOf(twin.maker)}\0${keyOf(twin.model)}`;
          if (twinKey === itemKey) {
            errors.push(`${twinWhere}: item cannot name itself as a twin`);
          }
          if (seenTwins.has(twinKey)) {
            errors.push(`${twinWhere}: duplicate twin ${twin.maker} ${twin.model}`);
          }
          seenTwins.add(twinKey);
        }
      }
    }

    expect(errors).toEqual([]);
  });

  it("has no duplicate names according to name_key", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];

    for (const category of expectedCategories) {
      const items = allItemsByCategory.get(category) ?? [];
      for (const item of items) {
        const key = `${keyOf(item.maker)}\0${keyOf(item.model)}`;
        const label = `${category}: ${item.maker} ${item.model}`;
        const existing = seen.get(key);
        if (existing) {
          duplicates.push(`${label} duplicates ${existing}`);
        } else {
          seen.set(key, label);
        }
      }
    }

    expect(duplicates).toEqual([]);
  });

  it("has symmetric twins for items present in the list", () => {
    const byKey = new Map<string, { category: Category; item: ItemEntry; twinKeys: Set<string> | null }>();
    for (const category of expectedCategories) {
      const items = allItemsByCategory.get(category) ?? [];
      for (const item of items) {
        const key = `${keyOf(item.maker)}\0${keyOf(item.model)}`;
        const twinKeys =
          item.twins === null
            ? null
            : new Set(item.twins.map((twin) => `${keyOf(twin.maker)}\0${keyOf(twin.model)}`));
        byKey.set(key, { category, item, twinKeys });
      }
    }

    const asymmetric: string[] = [];
    for (const [key, entry] of byKey.entries()) {
      if (entry.twinKeys === null) continue;
      for (const twinKey of entry.twinKeys) {
        const other = byKey.get(twinKey);
        if (!other) continue;
        if (other.twinKeys === null || !other.twinKeys.has(key)) {
          asymmetric.push(
            `${entry.category}: ${entry.item.maker} ${entry.item.model} names ${other.category}: ${other.item.maker} ${other.item.model}, but not back`,
          );
        }
      }
    }

    expect(asymmetric).toEqual([]);
  });

  it("allows an empty twins list only with a link that proves it", () => {
    const bad: string[] = [];
    for (const category of expectedCategories) {
      for (const item of allItemsByCategory.get(category) ?? []) {
        const label = `${category}: ${item.maker} ${item.model}`;
        const none = Array.isArray(item.twins) && item.twins.length === 0;
        if (none && !webLink.safeParse(item.noTwinsSource).success) bad.push(`${label}: empty list without noTwinsSource`);
        if (!none && item.noTwinsSource !== undefined) bad.push(`${label}: noTwinsSource without an empty list`);
      }
    }
    expect(bad).toEqual([]);
  });

  // "You cannot tell the size from one photo" counts as nothing visible.
  const isNothingVisible = (tell: string) =>
    tell.trim().toLowerCase() === "nothing visible" ||
    /\bsize\b.*(?:hard to judge|cannot|can't).*\bone photo\b|\bonly noticeable next to\b/i.test(tell);

  /** Every entry by name, with what it says about each twin: is anything visible? */
  function twinMap() {
    const byKey = new Map<string, { label: string; twins: Map<string, { name: string; nothing: boolean }> }>();
    for (const category of expectedCategories) {
      for (const item of allItemsByCategory.get(category) ?? []) {
        const twins = new Map<string, { name: string; nothing: boolean }>();
        for (const twin of item.twins ?? []) {
          twins.set(`${keyOf(twin.maker)}\0${keyOf(twin.model)}`, { name: `${twin.maker} ${twin.model}`, nothing: isNothingVisible(twin.tell) });
        }
        byKey.set(`${keyOf(item.maker)}\0${keyOf(item.model)}`, { label: `${category}: ${item.maker} ${item.model}`, twins });
      }
    }
    return byKey;
  }

  it("says 'nothing visible' in both directions or in neither", () => {
    const byKey = twinMap();
    const bad: string[] = [];
    for (const [aKey, a] of byKey) {
      for (const [bKey, ab] of a.twins) {
        const b = byKey.get(bKey);
        if (ab.nothing && b && !b.twins.get(aKey)?.nothing) bad.push(`${a.label} has nothing visible to ${b.label}, but not back`);
      }
    }
    expect(bad.sort()).toEqual([]);
  });

  it("gives items with nothing visible between them the same other twins", () => {
    const byKey = twinMap();
    const gaps = new Set<string>();
    for (const [aKey, a] of byKey) {
      for (const [bKey, ab] of a.twins) {
        const b = byKey.get(bKey);
        if (!ab.nothing || !b) continue;
        for (const [cKey, ac] of a.twins) {
          if (cKey === bKey) continue;
          const bc = b.twins.get(cKey);
          if (!bc) gaps.add(`${b.label} does not name ${ac.name} (${a.label} does)`);
          else if (bc.nothing !== ac.nothing) gaps.add(`${b.label} and ${a.label} disagree whether ${ac.name} looks different`);
        }
        for (const [cKey, bc] of b.twins) {
          if (cKey !== aKey && !a.twins.has(cKey)) gaps.add(`${a.label} does not name ${bc.name} (${b.label} does)`);
        }
      }
    }
    expect([...gaps].sort()).toEqual([]);
  });

  // Words that start a model name but that a tell may leave out: "iPhone 12" is written "12".
  const series = /^(?:iPhone|iPad|Instax|Osmo|Galaxy Tab|Galaxy Watch|Galaxy Z|Galaxy|Pixel|MacBook|Surface|ThinkPad|Apple Watch|Watch|Air Jordan|Air Max|Alpha|Gel-|WH-1000|QuietComfort(?= \d))\s*/;
  // Model names, or their last words, that are also plain words in a tell.
  const plainWords = new Set(["air", "pro", "mini", "se", "plus", "max", "ultra", "classic", "go", "era", "one", "color", "slim", "original", "solo", "studio", "flex", "high", "mid", "low", "x", "v2", "4"]);

  /** How a tell may write one model: in full, without brackets, or without the series word. */
  function namesOf(model: string): string[] {
    const full = model.replace(/\s*\([^)]*\)/g, "").trim();
    const short = full.replace(series, "");
    const names = [model, full, short, ...(/^QuietComfort \d/.test(full) ? [`QC${short}`] : [])];
    return names.filter((name) => name.length > 1 && !plainWords.has(name.toLowerCase()));
  }

  /** "Gen 2", "2nd gen" and "(2nd generation)" are all "gen 2"; "Mark III" and "Mk3" are "mark 3". */
  function generationsIn(value: string): string[] {
    const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7 };
    const found: string[] = [];
    for (const m of value.matchAll(/\bgen(?:eration)?\.? ?(\d+)\b|\b(\d+)(?:st|nd|rd|th)[ -]gen(?:eration)?\b|\b(?:mark|mk) ?([ivx]+|\d+)\b/gi)) {
      const mark = m[3];
      found.push(mark ? `mark ${roman[mark.toLowerCase()] ?? Number(mark)}` : `gen ${m[1] ?? m[2]}`);
    }
    return found;
  }

  /** The screen or case size in a name, however written: "15-inch", "XPS 15", "14", "41mm". */
  function sizesIn(category: Category, model: string): string[] {
    const found = [...model.matchAll(/(\d+(?:\.\d+)?)(?:-inch\b|-in\b|"| ?mm\b)/gi)].map((m) => m[1]!);
    if (category === "laptop" || category === "tablet") {
      for (const m of model.matchAll(/(?<!\b(?:gen|mark) )(?<![\w.])(\d{1,2}(?:\.\d)?)(?![\w.])/gi)) {
        if (Number(m[1]) >= 7 && Number(m[1]) <= 18) found.push(m[1]!);
      }
    }
    return found;
  }

  /** namesOf, and each name left out for being a word, with the maker in front of it. */
  function mentionsOf(maker: string, model: string): string[] {
    const full = model.replace(/\s*\([^)]*\)/g, "").trim();
    const names = namesOf(model);
    const leftOut = [full, full.replace(series, "")].filter((name) => name && !names.includes(name));
    return [...names, ...leftOut.map((name) => `${maker} ${name}`)];
  }

  // A comparison is about size when it is said of the whole product or of its screen.
  // A shape a photo shows, such as "gets thinner to the front", is not.
  const compared = "(?:larger|smaller|bigger|wider|narrower|taller|longer|shorter|thicker|thinner|deeper|slimmer)";
  const sizeTalk = [
    /\bsize[ds]?\b|\binch(?:es)?\b/i,
    new RegExp(`\\b(?:is|are|looks?|stands?|sits?) (?:(?:\\w+ly|much|a bit|a little|an?) )?${compared}\\b(?! (?:screen )?(?:bezels?|borders?))`, "i"),
    new RegExp(`\\b${compared} (?:body|screen|display|chassis|footprint|case|frame|tablet|laptop|watch)\\b(?! (?:bezels?|borders?))`, "i"),
    new RegExp(`\\b${compared} than\\b`, "i"),
  ];
  const speaksAboutSize = (tell: string) => sizeTalk.some((pattern) => pattern.test(tell));

  /** The product names in a tell that are not one of the pair's own. */
  function nameFinder(names: Set<string>) {
    const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escaped = [...names].sort((a, b) => b.length - a.length).map(escape);
    // Capitals matter: "switch" and "edge" are words, "Switch" and "Edge" are products.
    // A name takes the model words after it with it, so "Pixel 9 Pro" is never read out of "Pixel 9 Pro XL".
    const anyName = new RegExp(`(?<![\\w.+-])(?:${escaped.join("|")})(?![\\w+]|\\.\\d|-(?:inch|in|mm)\\b)(?: (?:Pro|Max|XL|Plus|Ultra|Mini|Fold|Flip|FE|SE|II|III|IV)(?![\\w+]))*`, "g");
    return (tell: string, own: Set<string>): string[] => {
      const rest = tell
        // "Gen 12" is checked as a generation below, not as the name "12".
        .replace(/\b(?:gen(?:eration)?\.? ?\d+|\d+(?:st|nd|rd|th)[ -]gen(?:eration)?)\b/gi, "~")
        // A bare number before a unit or a plain noun is a count, not a model.
        .replace(/\b\d+(?=[ -](?:degrees?|o'clock|lace|hour|eyelets|minutes))/g, "~");
      // Every name is read where it stands, longest first, and only then is it asked whose it is.
      return [...rest.matchAll(anyName)].map(([found]) => found).filter((found) => !own.has(found));
    };
  }

  it("reads a longer product name as a whole", () => {
    const thirdNames = nameFinder(new Set(["Pixel 9", "9", "Pixel 9 Pro", "9 Pro", "Pixel 9 Pro XL", "9 Pro XL", "Razr", "Razr+"]));
    const own = new Set([...namesOf("Pixel 9"), ...namesOf("Pixel 9 Pro")]);
    expect(thirdNames("Pixel 9 Pro XL has three rear cameras", own)).toEqual(["Pixel 9 Pro XL"]);
    expect(thirdNames("The 9 Pro XL is the one with three", own)).toEqual(["9 Pro XL"]);
    expect(thirdNames("Pixel 9 Pro has three rear cameras; Pixel 9 has two", own)).toEqual([]);
    // A longer name that no list holds is still not one of the pair.
    expect(thirdNames("Pixel 9 Pro Fold opens like a book", own)).toEqual(["Pixel 9 Pro Fold"]);
    expect(thirdNames("Razr+ has the larger screen", new Set(["Razr"]))).toEqual(["Razr+"]);
  });

  it("counts a name that is also a word when its maker stands before it", () => {
    const thirdNames = nameFinder(new Set([...mentionsOf("Vans", "Era"), ...mentionsOf("Apple", "iPad Air"), ...mentionsOf("Vans", "Authentic")]));
    const own = new Set([...mentionsOf("Vans", "Authentic"), ...mentionsOf("Vans", "Slip-On")]);
    expect(thirdNames("Vans Era has a padded collar", own)).toEqual(["Vans Era"]);
    expect(thirdNames("The collar is from an earlier era", own)).toEqual([]);
    expect(thirdNames("Vans Era has a padded collar", new Set(mentionsOf("Vans", "Era")))).toEqual([]);
  });

  it("reads a comparison of the whole product or its screen as being about size", () => {
    for (const tell of [
      "9315 is thinner with fewer ports",
      "The newer one is noticeably wider",
      "It has a narrower body",
      "A taller screen than before",
      "The case looks longer",
      "Wider than the older one",
      "It is larger",
    ]) {
      expect(speaksAboutSize(tell), tell).toBe(true);
    }
    for (const tell of [
      "A wedge that gets thinner to the front",
      "Thinner screen borders than before",
      "A wider notch at the top of the screen",
      "The side rails are flat",
    ]) {
      expect(speaksAboutSize(tell), tell).toBe(false);
    }
  });

  it("names no third product in a tell, and no size where both have the same one", () => {
    const names = new Set<string>();
    for (const category of expectedCategories) {
      for (const item of allItemsByCategory.get(category) ?? []) {
        for (const product of [item, ...(item.twins ?? [])]) for (const name of mentionsOf(product.maker, product.model)) names.add(name);
      }
    }
    // Longest first, so "S24 Ultra" is not read as "S24".
    const thirdNames = nameFinder(names);
    const bad: string[] = [];
    for (const category of expectedCategories) {
      for (const item of allItemsByCategory.get(category) ?? []) {
        for (const twin of item.twins ?? []) {
          const pair = `${category}: ${item.maker} ${item.model} -> ${twin.maker} ${twin.model} :: "${twin.tell}"`;
          const own = new Set([...mentionsOf(item.maker, item.model), ...mentionsOf(twin.maker, twin.model)]);
          for (const found of thirdNames(twin.tell, own)) bad.push(`${pair} names "${found}"`);
          const ownGenerations = new Set([...generationsIn(item.model), ...generationsIn(twin.model)]);
          for (const generation of generationsIn(twin.tell)) {
            if (!ownGenerations.has(generation)) bad.push(`${pair} names "${generation}"`);
          }
          const sizes = sizesIn(category, item.model);
          if (sizesIn(category, twin.model).some((size) => sizes.includes(size)) && speaksAboutSize(twin.tell)) bad.push(`${pair} speaks about size`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
