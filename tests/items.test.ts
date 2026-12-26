import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { lookInput, type Category } from "@/catalogue/types";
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

        if (!hasExactKeys(item, ["maker", "model", "year", "twins"])) {
          errors.push(`${where}: must have exact keys maker, model, year, twins`);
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

  it("has no empty twins list (use null until checked with pictures)", () => {
    const empties: string[] = [];
    for (const category of expectedCategories) {
      const items = allItemsByCategory.get(category) ?? [];
      for (const item of items) {
        if (Array.isArray(item.twins) && item.twins.length === 0) {
          empties.push(`${category}: ${item.maker} ${item.model}`);
        }
      }
    }
    expect(empties).toEqual([]);
  });

  it("does not mention size when both names have the same inch number", () => {
    const inchOf = (model: string) => /(\d+(?:\.\d+)?)-inch\b/i.exec(model)?.[1];
    const bad: string[] = [];
    for (const category of expectedCategories) {
      const items = allItemsByCategory.get(category) ?? [];
      for (const item of items) {
        if (!Array.isArray(item.twins)) continue;
        const aInch = inchOf(item.model);
        if (!aInch) continue;
        for (const twin of item.twins) {
          const bInch = inchOf(twin.model);
          if (bInch && aInch === bInch && /\bsize\b/i.test(twin.tell)) {
            bad.push(`${category}: ${item.maker} ${item.model} -> ${twin.maker} ${twin.model} :: "${twin.tell}"`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("gives 'nothing visible' pairs the same twin list and tells", () => {
    const isNothingVisible = (tell: string) =>
      tell.trim().toLowerCase() === "nothing visible" ||
      /\bsize\b.*(?:hard to judge|cannot|can't).*\bone photo\b/i.test(tell);

    const byKey = new Map<string, { label: string; twins: Map<string, string> }>();
    for (const category of expectedCategories) {
      const items = allItemsByCategory.get(category) ?? [];
      for (const item of items) {
        const key = `${keyOf(item.maker)}\0${keyOf(item.model)}`;
        const twins = new Map<string, string>();
        if (Array.isArray(item.twins)) {
          for (const twin of item.twins) {
            twins.set(`${keyOf(twin.maker)}\0${keyOf(twin.model)}`, twin.tell);
          }
        }
        byKey.set(key, { label: `${category}: ${item.maker} ${item.model}`, twins });
      }
    }

    const gaps = new Set<string>();
    for (const a of byKey.values()) {
      for (const [bKey, abTell] of a.twins.entries()) {
        if (!isNothingVisible(abTell)) continue;
        const b = byKey.get(bKey);
        if (!b) continue;
        for (const [cKey, acTell] of a.twins.entries()) {
          if (cKey === bKey) continue;
          const cLabel = byKey.get(cKey)?.label ?? cKey.replace("\0", " ");
          const bcTell = b.twins.get(cKey);
          if (bcTell === undefined) {
            gaps.add(`${b.label} missing twin ${cLabel} (same as ${a.label})`);
          } else if (isNothingVisible(acTell) ? !isNothingVisible(bcTell) : bcTell !== acTell) {
            gaps.add(`${b.label} -> ${cLabel} is "${bcTell}", but ${a.label} has "${acTell}"`);
          }
        }
      }
    }

    expect([...gaps].sort()).toEqual([]);
  });
});
