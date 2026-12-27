import { credit, problemWith, sourceLink, webLink } from "@/catalogue/types";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addItems as add, CATALOGUE_LOCK, checkItems as check, formatReport } from "@/catalogue/add";
import type { Db } from "@/db/client";
import type { Whole } from "@/db/whole";
import { match } from "@/server/match";
import { testDb, type TestDb } from "./test-db";

const run = promisify(execFile);
const TODAY = "2026-12-25";

const unitVector = (direction: number) => Array.from({ length: 512 }, (_, i) => (i === direction ? 1 : 0));

const goodPrice = (overrides: Record<string, unknown> = {}) => ({
  condition: "used",
  currency: "USD",
  lowCents: 45_000,
  highCents: 55_000,
  basis: "listings",
  evidenceCount: 5,
  sourceUrl: "https://example.com/iphone-15-pro",
  sourceName: "Example Market",
  moreSourceUrls: [],
  provider: "web",
  pricedOn: "2026-12-20",
  ...overrides,
});

const goodPicture = (direction = 0, overrides: Record<string, unknown> = {}) => ({
  url: `https://example.com/pic-${direction}.jpg`,
  credit: "Demo Photo",
  sha256: (direction + 1).toString(16).padStart(64, "0"),
  width: 800,
  height: 600,
  fingerprint: unitVector(direction),
  ...overrides,
});

const goodItem = (overrides: Record<string, unknown> = {}) => ({
  category: "phone",
  maker: "Apple",
  model: "iPhone 15 Pro",
  twins: [],
  versions: [
    {
      details: { storage: "256 GB" },
      prices: [goodPrice()],
    },
  ],
  pictures: [goodPicture(0)],
  ...overrides,
});

const WORDS = "Apple iPhone 15 Pro, blue titanium phone";
/** An item with what can be seen and its made-up numbers, as scripts/fingerprint-names.py would leave it. */
const named = (overrides: Record<string, unknown> = {}) =>
  goodItem({ words: WORDS.replace("Apple iPhone 15 Pro", `${overrides.maker ?? "Apple"} ${overrides.model ?? "iPhone 15 Pro"}`), nameFingerprint: unitVector(511), ...overrides });

let db: TestDb;
type OnWhole = { whole: Whole };
/** In every test of this file: a refused file leaves every table as it was, row for row, and its report holds nothing but refusals. */
const guarded = (work: typeof add) => async ({ whole }: OnWhole, input: unknown, today: string) => {
  const before = await everything();
  const report = await work(whole, input, today);
  if (report.refused.length > 0 && !report.refused[0]!.includes("not known whether")) {
    expect(await everything(), report.refused.join("\n")).toEqual(before);
    expect(report).toEqual({ added: [], refreshed: [], checked: [], unchanged: [], removed: [], leftOut: [], recognition: [], refused: [NOTHING, ...report.refused.slice(1)] });
    expect(report.refused.length).toBeGreaterThan(1);
  }
  return report;
};
const addItems = guarded(add);
const checkItems = guarded(check);
/** The same database, but each question of the transaction goes through `ask` first. */
const through = (ask: (text: string, query: Db["query"], params?: unknown[]) => Promise<unknown[]>): OnWhole => ({
  whole: (work) => db.whole((inside) => work({ query: (async (text: string, params?: unknown[]) => ask(text, inside.query, params)) as Db["query"] })),
});
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  await db.query("truncate looks, look_twins cascade");
});

const NOTHING = "Nothing was saved. Correct these and run the file again.";
/** All tables there are, so a new one counts too. */
async function everything() {
  const tables = await db.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public' order by tablename");
  const [row] = await db.query<{ all: unknown }>(`select jsonb_build_object(${tables.map(({ name }) => `'${name}', (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from ${name} t)`).join(", ")}) as all`);
  return row!.all;
}

describe("addItems", () => {
  it("adds a good item with version, price, picture and fingerprint", async () => {
    const report = await addItems(db, [goodItem()], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.added).toEqual(
      expect.arrayContaining([
        "Apple iPhone 15 Pro",
        "Apple iPhone 15 Pro, 256 GB",
        "Apple iPhone 15 Pro, 256 GB, used price",
        "Apple iPhone 15 Pro, picture 00000000",
      ]),
    );
    expect(await db.query("select count(*)::int as n from looks where checked_at is null")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
  });

  it("refuses a bad name, and saves nothing of the good items either", async () => {
    const report = await addItems(
      db,
      [
        goodItem({ maker: "demo@example.invalid", model: "Bad Phone" }),
        goodItem({ maker: "Apple", model: "iPhone 15 Pro" }),
      ],
      TODAY,
    );
    expect(report.refused.length).toBeGreaterThanOrEqual(1);
    expect(report.refused.some((r) => r.startsWith("Item 1: maker "))).toBe(true);
    expect(report.refused.join()).not.toMatch(/Bad Phone|demo@example/);
    expect(await db.query("select maker, model from looks")).toEqual([]);
  });

  it("refuses the whole item when any part (version, price, twin, picture) is bad and saves nothing of it", async () => {
    const item = goodItem({
      twins: [
        { maker: "Samsung", model: "Galaxy S24 Ultra" }, // missing sourceUrl for outside twin
      ],
      versions: [
        { details: { memory: "8 GB" }, prices: [goodPrice()] }, // wrong field for phone
        {
          details: { storage: "128 GB" },
          prices: [
            goodPrice({ pricedOn: "2027-01-01" }), // future date
            goodPrice({ condition: "new", basis: "retail", evidenceCount: 1, lowCents: 99_900, highCents: 99_900 }),
          ],
        },
      ],
      pictures: [
        goodPicture(0, { url: "http://example.com/insecure.jpg" }), // http not https
        goodPicture(1, { fingerprint: [0, 0, 0] }), // bad fingerprint
        goodPicture(2),
      ],
    });
    const report = await addItems(db, [item], TODAY);
    expect(report.refused).toHaveLength(5);
    expect(report.refused[0]).toBe(NOTHING);
    expect(report.refused.some((r) => r.includes("version") && r.includes("memory"))).toBe(true);
    expect(report.refused.some((r) => r.includes("price") && r.includes("pricedOn") && r.includes("future"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("url") && r.includes("https"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("fingerprint"))).toBe(true);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from prices")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);

    const badTwin = await addItems(db, [goodItem({ twins: [{ maker: "Samsung", model: "Galaxy S24 Ultra" }] })], TODAY);
    expect(badTwin.refused).toHaveLength(2);
    expect(badTwin.refused[0]).toBe(NOTHING);
    expect(badTwin.refused[1]).toContain("Galaxy S24 Ultra");
    expect(badTwin.refused[1]).toContain("source link");
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
  });

  it("refuses unknown fields", async () => {
    const report = await addItems(db, [goodItem({ extraField: "nope" })], TODAY);
    expect(report.refused).toHaveLength(2);
    expect(report.refused[1]).toBe("Apple iPhone 15 Pro: Unrecognized key.");
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
  });

  it("leaves nothing behind when a failure happens in the middle of saving an item", async () => {
    const failing = through((text, query, params) => (text.includes("insert into fingerprints") ? query("select 1 / 0") : query(text, params)));
    const report = await addItems(failing, [goodItem()], TODAY);
    expect(report.refused).toEqual([NOTHING, "Apple iPhone 15 Pro: division by zero."]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from prices")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 0 }]);
  });

  it("reports unchanged when running the same file twice", async () => {
    const first = await addItems(db, [goodItem()], TODAY);
    expect(first.refused).toEqual([]);
    expect(first.added.length).toBeGreaterThan(0);

    const second = await addItems(db, [goodItem()], TODAY);
    expect(second.refused).toEqual([]);
    expect(second.added).toEqual([]);
    expect(second.refreshed).toEqual([]);
    expect(second.unchanged).toEqual(
      expect.arrayContaining([
        "Apple iPhone 15 Pro",
        "Apple iPhone 15 Pro, 256 GB",
        "Apple iPhone 15 Pro, 256 GB, used price",
        "Apple iPhone 15 Pro, picture 00000000",
      ]),
    );
  });

  it("replaces a price when a newer date arrives (unchecked) and refuses an older or same-date different price", async () => {
    await addItems(db, [named()], TODAY);
    await checkItems(db, [named()], TODAY);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);

    // Older date with different amount -> refused
    const older = await addItems(
      db,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 40_000, pricedOn: "2026-12-19" })] }] })],
      TODAY,
    );
    expect(older.refused).toHaveLength(2);
    expect(older.refused[0]).toBe(NOTHING);
    expect(older.refused[1]).toContain("used price");
    expect(older.refused[1]).toContain("same or a newer date");
    expect(older.refreshed).toEqual([]);

    // Same date with different amount -> refused
    const same = await addItems(
      db,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 40_000, pricedOn: "2026-12-20" })] }] })],
      TODAY,
    );
    expect(same.refused).toHaveLength(2);
    expect(same.refused[0]).toBe(NOTHING);
    expect(same.refused[1]).toContain("used price");
    expect(same.refreshed).toEqual([]);

    // Newer date -> refreshed, unchecked, no longer in known_looks
    const newer = await addItems(
      db,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 42_000, pricedOn: "2026-12-22" })] }] })],
      TODAY,
    );
    expect(newer.refused).toEqual([]);
    expect(newer.refreshed).toEqual(["Apple iPhone 15 Pro, 256 GB, used price"]);
    expect(await db.query("select low_cents, priced_on, checked_at from prices")).toEqual([
      { low_cents: 42_000, priced_on: "2026-12-22", checked_at: null },
    ]);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
  });

  it("refuses an existing item if the category differs", async () => {
    await addItems(db, [goodItem()], TODAY);
    const report = await addItems(db, [goodItem({ category: "tablet" })], TODAY);
    expect(report.refused).toEqual([NOTHING, "Apple iPhone 15 Pro: Saved under category phone, not tablet."]);
  });

  it("handles similar names with and without different", async () => {
    await addItems(
      db,
      [goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", versions: [], pictures: [] })],
      TODAY,
    );

    const withoutDiff = await addItems(
      db,
      [goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", versions: [], pictures: [] })],
      TODAY,
    );
    expect(withoutDiff.refused.length).toBe(2);
    expect(withoutDiff.refused[1]).toContain("Model O Wireless");

    const withDiff = await addItems(
      db,
      [
        goodItem({
          maker: "Glorious",
          model: "Model O- Wireless",
          category: "other",
          different: ["Glorious Model O Wireless"],
          versions: [],
          pictures: [],
        }),
      ],
      TODAY,
    );
    expect(withDiff.refused).toEqual([]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 2 }]);
  });

  it("saves all twins of an item or none, with smaller ID first for look twins", async () => {
    const a = goodItem({
      maker: "Apple",
      model: "iPhone 15 Pro",
      twins: [
        { maker: "Apple", model: "iPhone 14 Pro" },
        { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" },
        { maker: "Google", model: "Pixel 8 Pro" }, // in this file, but refused there -> nothing is saved, and a is not blamed
      ],
      pictures: [goodPicture(0)],
    });
    const b = goodItem({
      maker: "Apple",
      model: "iPhone 14 Pro",
      twins: [{ maker: "Apple", model: "iPhone 15 Pro" }],
      pictures: [goodPicture(1)],
    });
    const c = goodItem({ maker: "Google", model: "Pixel 8 Pro", pictures: [goodPicture(2, { width: 0 })] });
    const report = await addItems(db, [a, b, c], TODAY);
    expect(report.refused).toEqual([NOTHING, expect.stringMatching(/^Google Pixel 8 Pro, picture 00000000: width/)]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 0 }]);
    expect(await db.query("select maker, model from outside_twins")).toEqual([]);

    // Without the wrong entry, the pair of this file is saved once, with the smaller ID first.
    const right = { ...a, twins: (a.twins as unknown[]).slice(0, 2) };
    for (const file of [[right, b], [b, right]]) {
      expect((await addItems(db, file, TODAY)).refused).toEqual([]);
      expect(await db.query("select look_id < twin_id as smaller_first from look_twins")).toEqual([{ smaller_first: true }]);
    }
  });

  it("refuses the whole item on duplicate version, price or picture within the same item", async () => {
    const item = goodItem({
      versions: [
        {
          details: { storage: "256 GB" },
          prices: [goodPrice(), goodPrice({ lowCents: 40_000 })],
        },
        {
          details: { storage: "256GB" },
          prices: [goodPrice()],
        },
      ],
      pictures: [goodPicture(0), goodPicture(0, { url: "https://example.com/dup.jpg" })],
    });
    const report = await addItems(db, [item], TODAY);
    expect(report.refused).toHaveLength(4);
    expect(report.refused[0]).toBe(NOTHING);
    expect(report.refused).toContain("Apple iPhone 15 Pro, 256 GB: Appears twice in this item.");
    expect(report.refused.some((r) => r.includes("used price") && r.includes("twice"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("twice"))).toBe(true);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from prices")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 0 }]);

    const dupVersion = await addItems(
      db,
      [
        goodItem({
          versions: [
            { details: { storage: "256 GB" }, prices: [goodPrice()] },
            { details: { storage: "256GB" }, prices: [goodPrice()] },
          ],
        }),
      ],
      TODAY,
    );
    expect(dupVersion.refused).toHaveLength(2);
    expect(dupVersion.refused[0]).toBe(NOTHING);
    expect(dupVersion.refused[1]).toContain("256 GB");
    expect(dupVersion.refused[1]).toContain("twice");
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 0 }]);
  });

  it("clears the look check when a new picture is added to a checked item", async () => {
    await addItems(db, [named()], TODAY);
    await checkItems(db, [named()], TODAY);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);

    const addPic = await addItems(db, [goodItem({ pictures: [goodPicture(0), goodPicture(1)] })], TODAY);
    expect(addPic.refused).toEqual([]);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
  });

  it("refuses the item at which the database fails, without the address, and still looks at the next one", async () => {
    const failing = (failure: (query: Db["query"]) => Promise<unknown[]>, calls = 0) =>
      through((text, query, params) => (text.includes("similar_looks") && calls++ === 0 ? failure(query) : query(text, params)));
    await addItems(db, [goodItem({ maker: "Google", model: "Pixel 9", category: "tablet", versions: [], pictures: [] })], TODAY);
    const file = [goodItem(), goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] })];
    const rest = "Google Pixel 9: Saved under category tablet, not phone.";
    expect((await addItems(failing(async () => { throw new Error("postgres://u:secret@h/db failed"); }), file, TODAY)).refused).toEqual([NOTHING, "Apple iPhone 15 Pro: (database address) failed.", rest]);
    // After a mistake that Postgres itself knows about, only the savepoint lets the next item be looked at.
    expect((await addItems(failing((query) => query("select 1 / 0")), file, TODAY)).refused).toEqual([NOTHING, "Apple iPhone 15 Pro: division by zero.", rest]);
  });
});

describe("checkItems", () => {
  it("checks an item with matching facts so it appears in known_looks", async () => {
    await addItems(db, [named()], TODAY);
    const report = await checkItems(db, [named()], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.checked).toEqual(
      expect.arrayContaining([
        "Apple iPhone 15 Pro",
        "Apple iPhone 15 Pro, 256 GB",
        "Apple iPhone 15 Pro, 256 GB, used price",
        "Apple iPhone 15 Pro, twins check",
      ]),
    );
    expect(await db.query("select maker, model, twins from known_looks")).toEqual([
      { maker: "Apple", model: "iPhone 15 Pro", twins: "none" },
    ]);
  });

  it("refuses a price with changed facts and does not set twins_checked_at when twins is null or mismatched", async () => {
    await addItems(db, [goodItem({ twins: [{ maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" }] })], TODAY);

    const report = await checkItems(
      db,
      [
        goodItem({
          twins: null,
          versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 44_000 })] }],
        }),
      ],
      TODAY,
    );
    expect(report.refused).toHaveLength(2);
    expect(report.refused[0]).toBe(NOTHING);
    expect(report.refused[1]).toContain("used price");
    expect(report.refused[1]).toContain("different facts");
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select twins_checked_at from looks")).toEqual([{ twins_checked_at: null }]);

    // Mismatched twins array
    const mismatch = await checkItems(db, [goodItem({ twins: [] })], TODAY);
    expect(mismatch.refused).toHaveLength(2);
    expect(mismatch.refused[0]).toBe(NOTHING);
    expect(mismatch.refused[1]).toContain("twins check");
    expect(await db.query("select twins_checked_at from looks")).toEqual([{ twins_checked_at: null }]);
  });

  it("refuses checking an unchecked look when pictures are missing, extra, or have a different link", async () => {
    await addItems(db, [goodItem({ pictures: [goodPicture(0)] })], TODAY);

    const missing = await checkItems(db, [goodItem({ pictures: [] })], TODAY);
    expect(missing.refused.some((r) => r.includes("picture"))).toBe(true);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);

    const extra = await checkItems(db, [goodItem({ pictures: [goodPicture(0), goodPicture(1)] })], TODAY);
    expect(extra.refused.some((r) => r.includes("picture"))).toBe(true);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);

    const wrongLink = await checkItems(db, [goodItem({ pictures: [goodPicture(0, { url: "https://example.com/other.jpg" })] })], TODAY);
    expect(wrongLink.refused.some((r) => r.includes("picture"))).toBe(true);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);
  });

  it("deletes wrongPictures before checking the look and lists them in removed", async () => {
    const pic0 = goodPicture(0);
    const pic1 = goodPicture(1);
    await addItems(db, [named({ pictures: [pic0, pic1] })], TODAY);

    const report = await checkItems(db, [named({ pictures: [pic0], wrongPictures: [pic1.sha256] })], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.removed).toEqual([`Apple iPhone 15 Pro, picture ${pic1.sha256.slice(0, 8)}`]);
    expect(formatReport(report)).toContain("Removed (1):");
    expect(await db.query("select sha256 from reference_pictures")).toEqual([{ sha256: pic0.sha256 }]);
    expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 1 }]);
    expect(await db.query("select maker, model from known_looks")).toEqual([{ maker: "Apple", model: "iPhone 15 Pro" }]);
  });

  it("refuses wrongPictures that are not saved for this item or also listed in pictures", async () => {
    const pic0 = goodPicture(0);
    const unknownSha = "f".repeat(64);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);

    const missing = await checkItems(db, [goodItem({ pictures: [pic0], wrongPictures: [unknownSha] })], TODAY);
    expect(missing.removed).toEqual([]);
    expect(missing.refused).toHaveLength(2);
    expect(missing.refused[0]).toBe(NOTHING);
    expect(missing.refused[1]).toContain(unknownSha.slice(0, 8));
    expect(missing.refused[1]).toContain("not saved");

    const overlap = await checkItems(db, [goodItem({ pictures: [pic0], wrongPictures: [pic0.sha256] })], TODAY);
    expect(overlap.removed).toEqual([]);
    expect(overlap.refused[0]).toBe(NOTHING);
    expect(overlap.refused.some((r) => r.includes(pic0.sha256.slice(0, 8)) && r.includes("both pictures and wrongPictures"))).toBe(true);
    expect(await db.query("select sha256 from reference_pictures")).toEqual([{ sha256: pic0.sha256 }]);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);
  });

  it("refreshes and checks a price on an already-checked look without pictures in the file", async () => {
    await addItems(db, [named()], TODAY);
    await checkItems(db, [named()], TODAY);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);

    const updated = {
      category: "phone",
      maker: "Apple",
      model: "iPhone 15 Pro",
      twins: [],
      versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 41_000, pricedOn: "2026-12-23" })] }],
    };
    const refreshed = await addItems(db, [updated], TODAY);
    expect(refreshed.refused).toEqual([]);
    expect(refreshed.refreshed).toEqual(["Apple iPhone 15 Pro, 256 GB, used price"]);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);

    const checked = await checkItems(db, [updated], TODAY);
    expect(checked.refused).toEqual([]);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);
  });
});

describe("scripts/add-items.mjs", () => {
  it("exits with code 1 and a plain message when called without a copy name or file", async () => {
    const noArgs = await run(process.execPath, ["scripts/add-items.mjs"]).catch((e: { code: number; stderr: string }) => e);
    expect((noArgs as { code: number }).code).toBe(1);
    expect((noArgs as { stderr: string }).stderr.trim().length).toBeGreaterThan(5);

    const noFile = await run(process.execPath, ["scripts/add-items.mjs", "add", "dev"]).catch((e: { code: number; stderr: string }) => e);
    expect((noFile as { code: number }).code).toBe(1);
    expect((noFile as { stderr: string }).stderr.trim().length).toBeGreaterThan(5);
  });

  it.each(["add", "check"])("refuses to %s a file whose letters would be saved wrong", async (command) => {
    const dir = mkdtempSync(join(tmpdir(), "pricey-t003-"));
    const good = JSON.stringify([{ credit: "Photo: René Studio" }]);
    const files: [Buffer, RegExp][] = [
      [Buffer.from(good, "latin1"), /not in UTF-8/],
      [Buffer.from(`\uFEFF${good}`, "utf16le"), /not in UTF-8/],
      [Buffer.from(good.replace("é", "\uFFFD")), /was lost before/],
      [Buffer.from(good.replace("é", "\\ufffd")), /was lost before/],
      [Buffer.from(good.replace("é", "\\ud800")), /was lost before/],
      // The right letters pass: the next thing that is wrong is the name of the copy.
      [Buffer.from(good), /^Name the database copy to change: dev$/],
      [Buffer.from(good.replace("é", "\\u00e9")), /^Name the database copy to change: dev$/],
    ];
    try {
      await Promise.all(files.map(async ([bytes, sentence], i) => {
        const file = join(dir, `${i}.json`);
        writeFileSync(file, bytes);
        const res = await run(process.execPath, ["scripts/add-items.mjs", command, "nosuchcopy", file]).catch((e: { code: number; stderr: string }) => e);
        expect((res as { code: number }).code, String(sentence)).toBe(1);
        expect((res as { stderr: string }).stderr.trim()).toMatch(sentence);
      }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("writes the whole report (>200,000 bytes) through a pipe before exiting with code 1", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pricey-t003-"));
    const itemsFile = join(dir, "big.json");
    const bigItems = Array.from({ length: 3_000 }, (_, i) => ({
      category: "phone",
      maker: `bad@example-${i}.invalid`,
      model: `Model ${i} ${"x".repeat(120)}`,
      twins: [],
      versions: [],
    }));
    writeFileSync(itemsFile, JSON.stringify(bigItems));
    try {
      const code = await run(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { readFileSync } from "node:fs";
           import { addItems, formatReport } from "./src/catalogue/add.ts";
           const items = JSON.parse(readFileSync(${JSON.stringify(itemsFile)}, "utf8"));
           const whole = async (work) => (await work({ query: async () => [{ names: [], versions: [] }] })).result;
           const report = await addItems(whole, items, "${TODAY}");
           console.log(formatReport(report));
           if (report.refused.length > 0) process.exitCode = 1;`,
        ],
        { maxBuffer: 10 * 1024 * 1024 },
      ).catch((e: { code: number; stdout: string; stderr: string }) => e);
      const res = code as { code: number; stdout: string };
      expect(res.code).toBe(1);
      expect(res.stdout.length).toBeGreaterThan(200_000);
      expect(res.stdout).toContain("Item 3000: ");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Round 2 fixes", () => {
  it("2. checks nothing when any picture is refused or contradictory", async () => {
    const pic0 = goodPicture(0);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);
    const before = await everything();

    const badPicReport = await checkItems(
      db,
      [goodItem({ pictures: [pic0, goodPicture(1, { url: "http://example.com/bad.jpg" })] })],
      TODAY,
    );
    expect(badPicReport.refused.some((r) => r.includes("picture"))).toBe(true);
    expect(await everything()).toEqual(before);

    const contraReport = await checkItems(
      db,
      [goodItem({ pictures: [pic0], wrongPictures: [pic0.sha256] })],
      TODAY,
    );
    expect(contraReport.refused.some((r) => r.includes("both pictures and wrongPictures"))).toBe(true);
    expect(await everything()).toEqual(before);
  });

  it("4. removes the outside_twins row when the twin gets its own entry", async () => {
    const first = goodItem({
      maker: "Apple",
      model: "iPhone 15 Pro",
      twins: [{ maker: "Apple", model: "iPhone 14 Pro", sourceUrl: "https://example.com/14pro" }],
      pictures: [goodPicture(0)],
    });
    const second = goodItem({
      maker: "Apple",
      model: "iPhone 14 Pro",
      twins: [],
      pictures: [goodPicture(1)],
    });
    await addItems(db, [first], TODAY);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 1 }]);

    await addItems(db, [second], TODAY);
    const reAdd = await addItems(db, [first], TODAY);
    expect(reAdd.refused).toEqual([]);
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);

    const checked = await checkItems(db, [first], TODAY);
    expect(checked.refused).toEqual([]);
    expect(checked.checked).toContain("Apple iPhone 15 Pro, twins check");
  });

  it("5. never lets a database address or password appear in the report", async () => {
    const secretUrl = "postgres://user:super-secret@db.example.com/prod";
    const report = await addItems(
      db,
      [goodItem({ maker: secretUrl, model: "Leaky" }), goodItem({ pictures: [goodPicture(0, { url: secretUrl })] })],
      TODAY,
    );
    expect(report.refused.length).toBeGreaterThanOrEqual(2);
    expect(formatReport(report)).not.toContain("super-secret");
    expect(report.refused.join("\n")).not.toContain("super-secret");
  });

  it("6. refuses a picture with width or height above 100,000 and names the field", async () => {
    const report = await addItems(
      db,
      [
        goodItem({
          pictures: [
            goodPicture(0, { width: 100_001 }),
            goodPicture(1, { height: 200_000 }),
            goodPicture(2),
          ],
        }),
      ],
      TODAY,
    );
    expect(report.refused).toHaveLength(3);
    expect(report.refused[0]).toBe(NOTHING);
    expect(report.refused.some((r) => r.includes("width"))).toBe(true);
    expect(report.refused.some((r) => r.includes("height"))).toBe(true);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 0 }]);
  });

  it("7. refreshes a picture with a new link and credit and clears the look check", async () => {
    const pic0 = goodPicture(0, { url: "https://example.com/old.jpg", credit: "Old Credit" });
    await addItems(db, [named({ pictures: [pic0] })], TODAY);
    await checkItems(db, [named({ pictures: [pic0] })], TODAY);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);

    const updatedPic = goodPicture(0, { url: "https://example.com/new.jpg", credit: "New Credit" });
    const report = await addItems(db, [goodItem({ pictures: [updatedPic] })], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.refreshed).toContain("Apple iPhone 15 Pro, picture 00000000");
    expect(await db.query("select url, credit from reference_pictures")).toEqual([
      { url: "https://example.com/new.jpg", credit: "New Credit" },
    ]);
    expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 1 }]);
    expect(await db.query("select checked_at, twins_checked_at from looks")).toEqual([
      { checked_at: null, twins_checked_at: null },
    ]);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
  });
});

describe("Round 3 fixes", () => {
  it("2. add clears twins_checked_at for both looks when adding a new twin, and keeps it when unchanged", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Apple", model: "iPhone 14 Pro", twins: [], pictures: [goodPicture(1)] });
    await addItems(db, [a, b], TODAY);
    await checkItems(db, [a, b], TODAY);
    expect(await db.query("select count(*)::int as n from looks where twins_checked_at is not null")).toEqual([{ n: 2 }]);

    // Re-adding with no twins keeps checks intact.
    await addItems(db, [a, b], TODAY);
    expect(await db.query("select count(*)::int as n from looks where twins_checked_at is not null")).toEqual([{ n: 2 }]);

    // Adding a new look_twin clears twins_checked_at on BOTH looks.
    await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [{ maker: "Apple", model: "iPhone 14 Pro" }], pictures: [goodPicture(0)] })], TODAY);
    expect(await db.query("select count(*)::int as n from looks where twins_checked_at is not null")).toEqual([{ n: 0 }]);

    // Re-check both, then re-add the same twin -> unchanged keeps checks.
    const aWithTwin = goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [{ maker: "Apple", model: "iPhone 14 Pro" }], pictures: [goodPicture(0)] });
    const bWithTwin = goodItem({ maker: "Apple", model: "iPhone 14 Pro", twins: [{ maker: "Apple", model: "iPhone 15 Pro" }], pictures: [goodPicture(1)] });
    await checkItems(db, [aWithTwin, bWithTwin], TODAY);
    expect(await db.query("select count(*)::int as n from looks where twins_checked_at is not null")).toEqual([{ n: 2 }]);
    await addItems(db, [aWithTwin], TODAY);
    expect(await db.query("select count(*)::int as n from looks where twins_checked_at is not null")).toEqual([{ n: 2 }]);

    // Adding a new outside_twin clears twins_checked_at on item a only.
    await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [{ maker: "Apple", model: "iPhone 14 Pro" }, { maker: "Google", model: "Pixel 9", sourceUrl: "https://example.com/pixel9" }], pictures: [goodPicture(0)] })], TODAY);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks order by model collate \"C\"")).toEqual([
      { model: "iPhone 14 Pro", ok: true },
      { model: "iPhone 15 Pro", ok: false },
    ]);
  });

  it("5. refuses the whole item on a malformed entry in different or wrongPictures", async () => {
    const pic0 = goodPicture(0);
    await addItems(db, [goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", versions: [], pictures: [pic0] })], TODAY);

    // Bad entry in `different` refuses the whole item before saving.
    const diffReport = await addItems(
      db,
      [goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", different: [123], versions: [], pictures: [] })],
      TODAY,
    );
    expect(diffReport.refused[0]).toBe(NOTHING);
    expect(diffReport.refused.some((r) => r.includes("different"))).toBe(true);
    expect(await db.query("select model from looks")).toEqual([{ model: "Model O Wireless" }]);

    // Bad entry in `wrongPictures` refuses the whole item and checks nothing.
    await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 15 Pro", pictures: [goodPicture(1)] })], TODAY);
    const before = await everything();
    const wpReport = await checkItems(
      db,
      [goodItem({ maker: "Apple", model: "iPhone 15 Pro", pictures: [goodPicture(1)], wrongPictures: ["not-a-sha"] })],
      TODAY,
    );
    expect(wpReport.refused[0]).toBe(NOTHING);
    expect(wpReport.refused.some((r) => r.includes("wrongPictures"))).toBe(true);
    expect(await everything()).toEqual(before);
  });
});

describe("Round 4 fixes", () => {
  it("compares pictures on an already-checked look when pictures are in the file, and leaves checked_at intact", async () => {
    const pic0 = goodPicture(0);
    const pic1 = goodPicture(1);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);
    await checkItems(db, [goodItem({ pictures: [pic0] })], TODAY);

    // Picture missing from file
    const missing = await checkItems(db, [goodItem({ pictures: [] })], TODAY);
    expect(missing.unchanged).not.toContain("Apple iPhone 15 Pro");
    expect(missing.refused.some((r) => r.includes("picture 00000000"))).toBe(true);
    expect(await db.query("select checked_at is not null as ok from looks")).toEqual([{ ok: true }]);

    // Extra picture in file
    const extra = await checkItems(db, [goodItem({ pictures: [pic0, pic1] })], TODAY);
    expect(extra.unchanged).not.toContain("Apple iPhone 15 Pro");
    expect(extra.refused.some((r) => r.includes("picture 00000000"))).toBe(true);
    expect(await db.query("select checked_at is not null as ok from looks")).toEqual([{ ok: true }]);

    // Changed link
    const changedLink = await checkItems(db, [goodItem({ pictures: [goodPicture(0, { url: "https://example.com/other.jpg" })] })], TODAY);
    expect(changedLink.unchanged).not.toContain("Apple iPhone 15 Pro");
    expect(changedLink.refused.some((r) => r.includes("picture 00000000"))).toBe(true);
    expect(await db.query("select checked_at is not null as ok from looks")).toEqual([{ ok: true }]);

    // Refused picture entry
    const refusedPic = await checkItems(db, [goodItem({ pictures: [pic0, goodPicture(1, { url: "http://example.com/bad.jpg" })] })], TODAY);
    expect(refusedPic.unchanged).not.toContain("Apple iPhone 15 Pro");
    expect(refusedPic.refused.some((r) => r.includes("picture"))).toBe(true);
    expect(await db.query("select checked_at is not null as ok from looks")).toEqual([{ ok: true }]);

    // Matching file -> unchanged
    const matching = await checkItems(db, [goodItem({ pictures: [pic0] })], TODAY);
    expect(matching.refused).toEqual([]);
    expect(matching.unchanged).toContain("Apple iPhone 15 Pro");
  });
});

describe("Round 5 fixes", () => {
  it("2. never loses a saved picture credit when the file omits credit", async () => {
    const picWithCredit = goodPicture(0, { credit: "Original Author" });
    await addItems(db, [goodItem({ pictures: [picWithCredit] })], TODAY);

    const { credit: _omit, ...picWithoutCredit } = picWithCredit;
    void _omit;
    const report = await addItems(db, [goodItem({ pictures: [picWithoutCredit] })], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.refreshed).toEqual([]);
    expect(report.unchanged).toContain("Apple iPhone 15 Pro, picture 00000000");
    expect(await db.query("select credit from reference_pictures")).toEqual([{ credit: "Original Author" }]);

    // New link without credit still keeps the saved credit.
    const moved = { ...picWithoutCredit, url: "https://example.com/moved.jpg" };
    const movedReport = await addItems(db, [goodItem({ pictures: [moved] })], TODAY);
    expect(movedReport.refused).toEqual([]);
    expect(movedReport.refreshed).toContain("Apple iPhone 15 Pro, picture 00000000");
    expect(await db.query("select url, credit from reference_pictures")).toEqual([
      { url: "https://example.com/moved.jpg", credit: "Original Author" },
    ]);
  });

  it("3. refuses same picture sha256 and link with different width, height, or fingerprint", async () => {
    const pic0 = goodPicture(0);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);

    for (const [label, changed] of [
      ["width", goodPicture(0, { width: 900 })],
      ["height", goodPicture(0, { height: 700 })],
      ["fingerprint", goodPicture(0, { fingerprint: unitVector(1) })],
    ] as const) {
      const report = await addItems(db, [goodItem({ pictures: [changed] })], TODAY);
      expect(report.unchanged, label).not.toContain("Apple iPhone 15 Pro, picture");
      expect(report.refused.some((r) => r.includes("wrongPictures") && r.includes("check")), label).toBe(true);
    }
  });

  it("4. script names exactly what is missing or wrong", async () => {
    const usage = "Usage: node scripts/add-items.mjs <add|check> <copy> <items.json>";
    const dir = mkdtempSync(join(tmpdir(), "pricey-t003-"));
    const good = join(dir, "items.json");
    const broken = join(dir, "broken.json");
    const absent = join(dir, "absent.json");
    writeFileSync(good, "[]");
    writeFileSync(broken, "[");
    const cases: [string[], string][] = [
      [[], `Say what to do: add or check. ${usage}`],
      [["remove", "dev", good], `The first word is not a command: use add or check. ${usage}`],
      ...["add", "check"].flatMap((cmd): [string[], string][] => [
        [[cmd], `The database copy and the items file are missing. ${usage}`],
        [[cmd, "items.json"], `The database copy is missing, such as dev. ${usage}`],
        [[cmd, good], `The database copy is missing, such as dev. ${usage}`],
        [[cmd, "dev"], `The items file is missing. ${usage}`],
        [[cmd, good, "dev"], `The database copy comes before the items file. ${usage}`],
        [[cmd, "dev", good, "more"], `There is more than a copy and an items file. ${usage}`],
        [[cmd, "dev", absent], "The items file cannot be read."],
        [[cmd, "dev", broken], "The items file is not valid JSON."],
        // Refused by name, before any address is used.
        [[cmd, "nosuchcopy", good], "Name the database copy to change: dev"],
      ]),
    ];
    try {
      for (const [args, sentence] of cases) {
        const res = await run(process.execPath, ["scripts/add-items.mjs", ...args]).catch((e: { code: number; stderr: string }) => e);
        expect((res as { code: number }).code, args.join(" ")).toBe(1);
        expect((res as { stderr: string }).stderr.trim(), args.join(" ")).toBe(sentence);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("Round 6 fixes", () => {
  const s24 = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };

  it("1. check confirms nothing when wrongPictures names a picture that is not saved for this item", async () => {
    await addItems(db, [goodItem()], TODAY);
    const before = await everything();
    const report = await checkItems(db, [goodItem({ wrongPictures: ["f".repeat(64)] })], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.checked).toEqual([]);
    expect(report.refused[0]).toBe(NOTHING);
  });

  it("2a. check never takes a missing outside twin link as a match", async () => {
    await addItems(db, [goodItem({ twins: [s24] })], TODAY);
    const report = await checkItems(db, [goodItem({ twins: [{ maker: "Samsung", model: "Galaxy S24" }] })], TODAY);
    expect(report.refused).toEqual([
      NOTHING,
      "Apple iPhone 15 Pro, twins check: The link of Samsung Galaxy S24 is missing.",
    ]);
    expect(await db.query("select twins_checked_at from looks")).toEqual([{ twins_checked_at: null }]);
  });

  it("2b. add saves nothing when a twin stands twice under another spelling", async () => {
    const twice = { maker: "samsung", model: "GALAXY  S24", sourceUrl: "https://example.com/other" };
    const pixel = { maker: "Google", model: "Pixel 9", sourceUrl: "https://example.com/pixel9" };
    const report = await addItems(db, [goodItem({ twins: [s24, twice, pixel] })], TODAY);
    expect(report.refused).toEqual([
      NOTHING,
      expect.stringMatching(/twin samsung GALAXY S24: Appears twice in this item\./i),
    ]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
  });

  it("2c. check confirms nothing when a twin stands twice", async () => {
    await addItems(db, [goodItem({ twins: [s24] })], TODAY);
    const before = await everything();
    const wrongFirst = { maker: "samsung", model: "GALAXY  S24", sourceUrl: "https://example.com/other" };
    const report = await checkItems(db, [goodItem({ twins: [wrongFirst, s24] })], TODAY);
    expect(report.refused[0]).toBe(NOTHING);
    expect(report.refused.some((r) => r.includes("Appears twice"))).toBe(true);
    expect(await everything()).toEqual(before);
  });

  it("3. says unchanged for everything when a file with two similar names runs again", async () => {
    const plain = goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", versions: [], pictures: [] });
    const minus = goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", different: ["Glorious Model O Wireless"], versions: [], pictures: [] });
    expect((await addItems(db, [plain, minus], TODAY)).refused).toEqual([]);
    const again = await addItems(db, [plain, minus], TODAY);
    expect(again.refused).toEqual([]);
    expect(again.added).toEqual([]);
    expect(again.unchanged).toEqual(["Glorious Model O Wireless", "Glorious Model O- Wireless"]);
  });
});

describe("name fingerprints (T-022)", () => {
  const known = async () => (await db.query<{ n: number }>("select count(*)::int as n from known_looks"))[0]!.n;
  const checkedAt = () => db.query("select checked_at is not null as ok from looks");
  const savedName = () => db.query<{ words: string; numbers: string }>("select words, numbers::text as numbers from name_fingerprints_models_1");
  /** Made-up numbers at this cosine distance from those in `named`. */
  const away = (distance: number) => Array.from({ length: 512 }, (_, i) => (i === 511 ? 1 - distance : i === 0 ? Math.sqrt(1 - (1 - distance) ** 2) : 0));
  const LABEL = "Apple iPhone 15 Pro, name fingerprint";

  it("goes the whole way: added, checked, then known to match() by its own name fingerprint", async () => {
    await db.query("truncate door");
    await db.query("select set_password('not used here')");
    const [door] = await db.query<{ version: string }>("select version from door");
    const added = await addItems(db, [named()], TODAY);
    expect(added.refused).toEqual([]);
    expect(added.added).toContain(LABEL);
    expect(added.recognition).toEqual(["The app could recognise 1 of 1 items once they are checked."]);
    expect(await known()).toBe(0);
    expect((await checkItems(db, [named()], TODAY)).refused).toEqual([]);
    // A tap that fits both the photo (direction 0) and the words (direction 511).
    const tap = Array.from({ length: 512 }, (_, i) => (i === 0 ? 0.95 : i === 511 ? Math.sqrt(1 - 0.95 ** 2) : 0));
    expect(await match(db, door!.version, tap)).toMatchObject({ answer: "known", item: { maker: "Apple", model: "iPhone 15 Pro" } });
  });

  it("saves the words with their numbers made to length 1", async () => {
    await addItems(db, [named({ nameFingerprint: unitVector(3).map((n) => n * 7) })], TODAY);
    expect(await savedName()).toEqual([{ words: WORDS, numbers: `[${unitVector(3).join()}]` }]);
  });

  it("refuses words without numbers and numbers without words, and saves nothing of the item", async () => {
    for (const half of [{ words: WORDS }, { nameFingerprint: unitVector(511) }]) {
      const report = await addItems(db, [goodItem(half)], TODAY);
      expect(report.refused).toEqual([
        NOTHING,
        `${LABEL}: words and nameFingerprint go together.`,
      ]);
    }
    expect(await savedName()).toEqual([]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
  });

  it("filters the words like a name, at most 200 letters, and refuses numbers that are no fingerprint", async () => {
    for (const bad of [
      { words: "Apple iPhone, write to demo@example.invalid" },
      { words: `Apple iPhone ${"very ".repeat(40)}blue` },
      { nameFingerprint: [0, 0, 0] },
    ]) {
      const report = await addItems(db, [named(bad)], TODAY);
      expect(report.refused).toHaveLength(2);
      expect(report.refused[0]).toBe(NOTHING);
      expect(report.refused[1]).toContain(LABEL);
    }
    expect(await savedName()).toEqual([]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    const checked = await checkItems(db, [named({ nameFingerprint: [0, 0, 0] })], TODAY);
    expect(checked.refused).toHaveLength(2);
    expect(checked.refused[0]).toBe(NOTHING);
    expect(checked.refused[1]).toContain(LABEL);
    expect(await checkedAt()).toEqual([]);
  });

  it("never changes what is saved: other words or other numbers are refused, nearly the same are unchanged", async () => {
    await addItems(db, [named()], TODAY);
    await checkItems(db, [named()], TODAY);
    const before = await savedName();

    const words = await addItems(db, [named({ words: "Apple iPhone 15 Pro, black phone" })], TODAY);
    expect(words.refused).toEqual([
      NOTHING,
      `${LABEL}: Other words are saved for this item, and what is saved never changes.`,
    ]);
    const numbers = await addItems(db, [named({ nameFingerprint: away(0.002) })], TODAY);
    expect(numbers.refused).toEqual([
      NOTHING,
      `${LABEL}: Other numbers are saved for these words, and what is saved never changes.`,
    ]);
    const near = await addItems(db, [named({ nameFingerprint: away(0.0005) })], TODAY);
    expect(near.refused).toEqual([]);
    expect(near.unchanged).toContain(LABEL);

    expect(await savedName()).toEqual(before);
    expect(await known()).toBe(1);
  });

  it("gives a look saved without them its words and numbers, and takes its check back", async () => {
    await addItems(db, [goodItem()], TODAY);
    await checkItems(db, [goodItem()], TODAY);
    const report = await addItems(db, [named()], TODAY);
    expect(report.added).toEqual([LABEL]);
    expect(await db.query("select checked_at, twins_checked_at from looks")).toEqual([{ checked_at: null, twins_checked_at: null }]);
    expect(await known()).toBe(0);
    await checkItems(db, [named()], TODAY);
    expect(await known()).toBe(1);
  });

  it("confirms the look only when the words in the file are exactly the saved ones", async () => {
    await addItems(db, [named()], TODAY);
    const refusal = [
      NOTHING,
      "Apple iPhone 15 Pro, words: The words in the file are not the saved ones.",
    ];
    for (const item of [goodItem(), named({ words: WORDS.toLowerCase() })]) {
      expect((await checkItems(db, [item], TODAY)).refused).toEqual(refusal);
      expect(await checkedAt()).toEqual([{ ok: false }]);
    }
    await checkItems(db, [named()], TODAY);
    // Once checked, a file may leave the words out, but may not say something else.
    expect((await checkItems(db, [goodItem()], TODAY)).refused).toEqual([]);
    expect((await checkItems(db, [named({ words: "Apple iPhone 15 Pro, red phone" })], TODAY)).refused).toEqual(refusal);
  });

  it("checks a look without a name fingerprint, and says the app cannot recognise it yet", async () => {
    await addItems(db, [goodItem()], TODAY);
    expect((await checkItems(db, [named()], TODAY)).refused).toHaveLength(2); // NOTHING + words that were never saved
    const report = await checkItems(db, [goodItem()], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.checked).toContain("Apple iPhone 15 Pro");
    expect(formatReport(report)).toContain("Apple iPhone 15 Pro: The app cannot recognise it yet: no name fingerprint.");
    expect(await known()).toBe(0);
  });

  it("ends the add report with what the app could recognise, and why not the others", async () => {
    const bare = named({ model: "iPhone 14 Pro", versions: [], pictures: [] });
    const nameless = goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] });
    const lacking = ["Apple iPhone 14 Pro: no picture, no price.", "Google Pixel 9: no name fingerprint."];
    // A refused file would add nothing, so it says nothing about that either.
    const twice = await addItems(db, [named(), bare, nameless, named()], TODAY);
    expect(twice.refused).toEqual([NOTHING, ...Array(2).fill("Apple iPhone 15 Pro: This item stands twice in this file (entries 1 and 4).")]);
    expect(twice.recognition).toEqual([]);
    const report = await addItems(db, [named(), bare, nameless], TODAY);
    expect(report.recognition).toEqual(["The app could recognise 1 of 3 items once they are checked.", ...lacking]);
    expect(formatReport(report).split("\n\n").at(-1)).toContain("Recognition (3):");
  });
});

describe("Round 7 fixes", () => {
  const pic0 = goodPicture(0);

  it.each([
    ["a width of 0", goodPicture(0, { width: 0 }), pic0.sha256, "picture 00000000: width"],
    ["capital letters", goodPicture(9, { sha256: "A".repeat(64) }), "a".repeat(64), "picture 1 of the file: sha256"],
  ])("1. refuses a malformed picture entry (%s) and deletes nothing", async (_, entry, wrong, reason) => {
    const saved = goodPicture(0, { sha256: wrong });
    await addItems(db, [goodItem({ pictures: [saved] })], TODAY);
    const before = await everything();
    const report = await checkItems(db, [goodItem({ pictures: [entry], wrongPictures: [wrong] })], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.removed).toEqual([]);
    expect(report.refused[0]).toBe(NOTHING);
    expect(report.refused[1]).toContain(reason);
  });

  it("1. deletes nothing when any picture entry is malformed", async () => {
    const pic1 = goodPicture(1);
    await addItems(db, [goodItem({ pictures: [pic0, pic1] })], TODAY);
    for (const file of [
      { pictures: [pic0, goodPicture(2, { width: 0 })], wrongPictures: [pic1.sha256] },
      { pictures: [pic0], wrongPictures: [pic1.sha256, "not-a-sha"] },
    ]) {
      const report = await checkItems(db, [goodItem(file)], TODAY);
      expect(report.removed).toEqual([]);
      expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 2 }]);
    }
  });

  it("2. deletes the outside twin of the other item when the real pair is saved", async () => {
    const a = goodItem({ twins: [{ maker: "Apple", model: "iPhone 14 Pro", sourceUrl: "https://example.com/14pro" }] });
    const b = goodItem({ model: "iPhone 14 Pro", twins: [{ maker: "Apple", model: "iPhone 15 Pro" }], pictures: [goodPicture(1)] });
    await addItems(db, [a], TODAY);
    await addItems(db, [b], TODAY);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
    const report = await checkItems(db, [a], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.checked).toContain("Apple iPhone 15 Pro, twins check");
  });

  it("3. survives 150,000 bad entries, lists the first 20 with a count, and goes on", async () => {
    const huge = goodItem({ versions: Array(150_000).fill(0), twins: [{ maker: "Samsung", model: "Galaxy S24" }] });
    const next = goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)], extra: 1 });
    const report = await addItems(db, [huge, next], TODAY);
    expect(report.refused).toHaveLength(23);
    expect(report.refused[1]).toContain("version");
    expect(report.refused[21]).toBe("Apple iPhone 15 Pro: And 149980 more refusals.");
    expect(report.refused[22]).toContain("Google Pixel 9: Unrecognized key");
  }, 60_000);

  it.each(["__proto__", "constructor", "toString"])("4. refuses the unknown field %s in every object of the file", async (key) => {
    const withKey = (value: object) => JSON.parse(`{"${key}":"bad",${JSON.stringify(value).slice(1)}`) as unknown;
    const version = { details: { storage: "256 GB" }, prices: [goodPrice()] };
    const twin = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };
    const files: [string, unknown, string][] = [
      ["item", withKey(goodItem()), "looks"],
      ["version", goodItem({ versions: [withKey(version)] }), "versions"],
      ["details", goodItem({ versions: [{ ...version, details: JSON.parse(`{"${key}":"bad"}`) as unknown }] }), "versions"],
      ["price", goodItem({ versions: [{ ...version, prices: [withKey(goodPrice())] }] }), "prices"],
      ["picture", goodItem({ pictures: [withKey(goodPicture(0))] }), "reference_pictures"],
      ["twin", goodItem({ twins: [withKey(twin)] }), "outside_twins"],
    ];
    for (const [where, item, table] of files) {
      await db.query("truncate looks, look_twins cascade");
      const report = await addItems(db, [item], TODAY);
      expect(report.refused.join("\n"), where).toContain("Unrecognized key");
      expect(report.refused.join("\n"), where).not.toContain(key);
      expect(await db.query(`select count(*)::int as n from ${table}`), where).toEqual([{ n: 0 }]);
    }
  });
});

describe("name fingerprints in a merged report and with odd input (T-022)", () => {
  const LABEL = "Apple iPhone 15 Pro, name fingerprint";

  it("never cuts the recognition lines at the limit for refusals", async () => {
    const bad = Array.from({ length: 25 }, (_, i) => named({ model: `iPhone ${i + 20}`, versions: Array(25).fill(0), pictures: [] }));
    const bare = Array.from({ length: 25 }, (_, i) => named({ model: `iPhone ${i + 50}`, versions: [], pictures: [] }));
    const mixed = await addItems(db, [...bad, ...bare], TODAY);
    expect(mixed.refused.filter((r) => r.includes("more refusals"))).toHaveLength(25);
    const report = await addItems(db, bare, TODAY);
    expect(report.recognition).toHaveLength(26); // the total, and a line for each saved item
    expect(report.recognition[0]).toBe("The app could recognise 0 of 25 items once they are checked.");

    const nameless = bare.map((item) => ({ ...item, words: undefined, nameFingerprint: undefined }));
    await db.query("truncate looks, look_twins cascade");
    await addItems(db, nameless, TODAY);
    expect((await checkItems(db, nameless, TODAY)).recognition).toHaveLength(25);
  }, 60_000);

  const proto = JSON.parse('{"__proto__": {"length": 512}}') as unknown;
  it.each<[string, Record<string, unknown>]>([
    ["a huge list of numbers", { nameFingerprint: Array(3_000_000).fill(1) }],
    ["a huge list of other things", { nameFingerprint: Array(3_000_000).fill("x") }],
    ["512 things that are no numbers", { nameFingerprint: Array(512).fill(proto) }],
    ["an object with __proto__ as numbers", { nameFingerprint: proto }],
    ["a huge list as words", { words: Array(3_000_000).fill("x") }],
    ["an object with __proto__ as words", { words: proto }],
    ["a huge line as words", { words: "very ".repeat(200_000) }],
  ])("refuses %s, and still looks at the next item", async (_, odd) => {
    const next = named({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)], extra: 1 });
    const report = await addItems(db, [named(odd), next], TODAY);
    expect(report.refused).toEqual([
      NOTHING,
      expect.stringContaining(`${LABEL}: `),
      expect.stringContaining("Google Pixel 9: Unrecognized key"),
    ]);
    const checked = await checkItems(db, [named(odd)], TODAY);
    expect(checked.refused[1]).toContain(`${LABEL}: `);
  }, 60_000);
});

describe("Round 8 fixes", () => {
  const price = (overrides: Record<string, unknown> = {}) =>
    goodPrice({ lowCents: 50_000, sourceCredit: "Demo Guide", moreSourceUrls: ["https://other.example.org/guide"], ...overrides });
  const version = (overrides: Record<string, unknown> = {}, prices: unknown[] = [price()]) => ({ details: { storage: "256 GB" }, prices, ...overrides });
  const outside = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };
  const entry = { maker: "Apple", model: "iPhone 14 Pro" };
  const complete = (overrides: Record<string, unknown> = {}) => goodItem({ twins: [outside, entry], versions: [version()], ...overrides });
  const withPrice = (overrides: Record<string, unknown>) => complete({ versions: [version({}, [price(overrides)])] });
  const withPicture = (overrides: Record<string, unknown>) => complete({ pictures: [goodPicture(0, overrides)] });
  const withTwins = (...twins: unknown[]) => complete({ twins });
  const { sourceCredit: _c, ...noSourceCredit } = price() as Record<string, unknown>;
  const { credit: _p, ...noPictureCredit } = goodPicture(0);
  void _c; void _p;

  async function setUp() {
    const other = goodItem({ model: "iPhone 14 Pro", twins: [], versions: [], pictures: [goodPicture(1)] });
    expect((await addItems(db, [other, complete()], TODAY)).refused).toEqual([]);
  }
  const unchecked = {
    look: "select checked_at as at from looks where model = 'iPhone 15 Pro'",
    version: "select checked_at as at from versions",
    price: "select checked_at as at from prices",
    twins: "select twins_checked_at as at from looks where model = 'iPhone 15 Pro'",
  };
  type Part = keyof typeof unchecked;

  const changes: [string, Record<string, unknown>, Part[]][] = [
    ["category", complete({ category: "tablet" }), ["look", "version", "price", "twins"]],
    ["maker", complete({ maker: "Appel" }), ["look", "version", "price", "twins"]],
    ["model", complete({ model: "iPhone 15 Max" }), ["look", "version", "price", "twins"]],
    ["maker spelling", complete({ maker: "APPLE" }), ["look"]],
    ["model spelling", complete({ model: "iPhone 15  PRO" }), ["look"]],
    ["version details", complete({ versions: [version({ details: { storage: "512 GB" } })] }), ["version", "price"]],
    ["version left out", complete({ versions: [] }), ["version", "price"]],
    ["version added", complete({ versions: [version(), version({ details: { storage: "1 TB" } })] }), []],
    ["price condition", withPrice({ condition: "new" }), ["price"]],
    ["price currency", withPrice({ currency: "EUR" }), ["price"]],
    ["lowCents", withPrice({ lowCents: 49_000 }), ["price"]],
    ["highCents", withPrice({ highCents: 56_000 }), ["price"]],
    ["basis", withPrice({ basis: "guides" }), ["price"]],
    ["evidenceCount", withPrice({ evidenceCount: 6 }), ["price"]],
    ["sourceUrl", withPrice({ sourceUrl: "https://example.com/else" }), ["price"]],
    ["sourceName", withPrice({ sourceName: "Another Market" }), ["price"]],
    ["sourceCredit", withPrice({ sourceCredit: "Someone Else" }), ["price"]],
    ["sourceCredit left out", complete({ versions: [version({}, [noSourceCredit])] }), ["price"]],
    ["moreSourceUrls", withPrice({ moreSourceUrls: [] }), ["price"]],
    ["provider", withPrice({ provider: "auto.dev" }), ["price"]],
    ["pricedOn", withPrice({ pricedOn: "2026-12-19" }), ["price"]],
    ["price left out", complete({ versions: [version({}, [])] }), ["price"]],
    ["price added", complete({ versions: [version({}, [price(), price({ condition: "new", basis: "retail" })])] }), []],
    ["picture url", withPicture({ url: "https://example.com/else.jpg" }), ["look"]],
    ["picture credit", withPicture({ credit: "Someone Else" }), ["look"]],
    ["picture credit left out", complete({ pictures: [noPictureCredit] }), ["look"]],
    ["picture sha256", withPicture({ sha256: "e".repeat(64) }), ["look"]],
    ["width", withPicture({ width: 801 }), ["look"]],
    ["height", withPicture({ height: 601 }), ["look"]],
    ["fingerprint", withPicture({ fingerprint: unitVector(3) }), ["look"]],
    ["picture left out", complete({ pictures: [] }), ["look"]],
    ["picture added", complete({ pictures: [goodPicture(0), goodPicture(2)] }), ["look"]],
    ["twin maker", withTwins({ ...outside, maker: "Sony" }, entry), ["twins"]],
    ["twin model", withTwins(outside, { ...entry, model: "iPhone 13 Pro" }), ["twins"]],
    ["outside twin spelling", withTwins({ ...outside, model: "GALAXY S24" }, entry), ["twins"]],
    ["entry twin spelling", withTwins(outside, { ...entry, maker: "APPLE" }), ["twins"]],
    ["twin sourceUrl", withTwins({ ...outside, sourceUrl: "https://example.com/else" }, entry), ["twins"]],
    ["twin left out", withTwins(entry), ["twins"]],
    ["twin added", withTwins(outside, entry, { maker: "Google", model: "Pixel 9", sourceUrl: "https://example.com/p9" }), ["twins"]],
  ];

  it.each(changes)("1. check refuses a change of %s and leaves that part unchecked", async (name, changed, parts) => {
    await setUp();
    const report = await checkItems(db, [changed], TODAY);
    // What a checker takes out is no mistake (round 16). It stays unchecked and is listed.
    if (/^(version|price) left out$/.test(name)) expect(report).toMatchObject({ refused: [], leftOut: expect.arrayContaining([expect.stringContaining("so it stays unchecked")]) });
    else expect(report.refused.length).toBeGreaterThan(0);
    for (const part of parts) expect(await db.query(unchecked[part]), part).toEqual([{ at: null }]);
  });

  it("1. check passes the unchanged item, also with numbers within a cosine distance of 0.001", async () => {
    await setUp();
    const near = unitVector(0).map((value, i) => (i === 1 ? 0.02 : value));
    const report = await checkItems(db, [withPicture({ fingerprint: near })], TODAY);
    expect(report.refused).toEqual([]);
    for (const part of Object.keys(unchecked) as Part[]) expect(await db.query(unchecked[part]), part).not.toEqual([{ at: null }]);
  });

  it("1. check refuses a version detail spelled in another way", async () => {
    const item = (edition: string) => goodItem({ category: "console", maker: "Sony", model: "PlayStation 5", versions: [version({ details: { edition } })] });
    await addItems(db, [item("Slim")], TODAY);
    const report = await checkItems(db, [item("SLIM")], TODAY);
    expect(report.refused.some((r) => r.includes("edition"))).toBe(true);
    expect(await db.query("select checked_at from versions")).toEqual([{ checked_at: null }]);
  });

  it.each([["the item", "insert into looks"], ["its twins", "insert into outside_twins"]])("2. keeps the message when saving %s fails", async (_, failing) => {
    const flaky = through((text, query, params) => (text.includes(failing) ? Promise.reject(new Error("connection lost")) : query(text, params)));
    const report = await addItems(flaky, [goodItem({ twins: [outside] })], TODAY);
    expect(report.refused).toEqual([NOTHING, "Apple iPhone 15 Pro: connection lost."]);
  });
});

describe("one wrong part refuses the whole item", () => {
  const picture = (n: number, overrides: Record<string, unknown> = {}) => goodPicture(n, overrides);
  const outside = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };

  it.each<[string, Record<string, unknown>]>([
    ["a version", { versions: [{ details: { storage: "256 GB" }, prices: [goodPrice()] }, { details: { nonsense: "x" }, prices: [] }] }],
    ["a price", { versions: [{ details: { storage: "256 GB" }, prices: [goodPrice(), { condition: "new" }] }] }],
    ["the same version twice", { versions: [{ details: { storage: "256 GB" }, prices: [] }, { details: { storage: "256 gb" }, prices: [] }] }],
    ["a picture", { pictures: [picture(0), picture(1, { width: 0 })] }],
    ["the numbers of a picture", { pictures: [picture(0), picture(1, { fingerprint: [] })] }],
    ["a twin", { twins: [outside, { maker: "Samsung" }] }],
    ["the same twin twice", { twins: [outside, { ...outside, model: "GALAXY  S24" }] }],
    ["an entry in different", { different: ["Apple iPhone 14 Pro", 5] }],
    ["the words", { words: "phone" }],
    ["wrongPictures in add", { wrongPictures: ["a".repeat(64)] }],
  ])("add saves nothing when %s is wrong, and still looks at the next item", async (_, wrong) => {
    const report = await addItems(db, [goodItem(wrong), goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(5)], extra: 1 })], TODAY);
    expect(await db.query("select model from looks")).toEqual([]);
    expect(report.refused[1]).toMatch(/^Apple iPhone 15 Pro/);
    expect(report.refused.at(-1)).toContain("Google Pixel 9: Unrecognized key");
  });

  it("add changes nothing about a saved and checked item when one part of the file is wrong", async () => {
    const item = goodItem({ pictures: [picture(0)], twins: [outside] });
    await addItems(db, [item], TODAY);
    await checkItems(db, [item], TODAY);
    const before = await everything();
    await addItems(db, [goodItem({ twins: [outside], pictures: [picture(0, { credit: "New Credit" }), picture(1), picture(2, { height: -1 })] })], TODAY);
    expect(await everything()).toEqual(before);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a twin of its own without a link", { twins: [{ maker: "Nokia", model: "3310" }] }],
    ["the same twin twice", { twins: [outside, { ...outside, model: "GALAXY  S24" }] }],
    ["itself as a twin", { twins: [{ maker: "Google", model: "Pixel  9" }] }],
    ["the same version twice", { versions: [{ details: { storage: "256 GB" }, prices: [] }, { details: { storage: "256 gb" }, prices: [] }] }],
    ["wrongPictures in add", { wrongPictures: ["a".repeat(64)] }],
    ["an unknown field", { extra: 1 }],
  ])("add changes nothing of an item when its twin in the same file has %s, also through a third one", async (_, wrong) => {
    const checked = goodItem({ pictures: [picture(0)], twins: [outside] });
    await addItems(db, [checked], TODAY);
    await checkItems(db, [checked], TODAY);
    const before = await everything();
    const first = goodItem({ pictures: [picture(0)], twins: [outside, { maker: "Apple", model: "iPhone 14" }], versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ pricedOn: TODAY, lowCents: 61_000, highCents: 62_000 })] }] });
    const second = goodItem({ model: "iPhone 14", different: ["Apple iPhone 15 Pro"], pictures: [picture(1)], twins: [{ maker: "Google", model: "Pixel 9" }] });
    const third = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(2)], ...wrong });
    for (const file of [[first, second, third], [third, second, first]]) {
      const { refused } = await addItems(db, file, TODAY);
      expect(await everything()).toEqual(before);
      // Only the wrong one is blamed, and nobody for having it as a twin.
      expect(refused.length).toBeGreaterThan(1);
      expect(refused.slice(1).filter((line) => !line.startsWith("Google Pixel 9"))).toEqual([]);
    }
  });

  it.each([["add", addItems], ["check", checkItems]] as const)("%s saves nothing whichever question the database fails at, always gives a report, and still looks at the rest", async (mode, work) => {
    const file = [goodItem({ pictures: [picture(0)], twins: [{ maker: "Google", model: "Pixel 9" }, outside] }), goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1)], twins: [{ maker: "Apple", model: "iPhone 15 Pro" }] })];
    if (mode === "check") await addItems(db, file, TODAY);
    const start = db.whole;
    let asked = 0;
    // First only count: the whole is undone again.
    await work({ whole: (inner) => start(async (inside) => ({ ...(await inner({ query: ((text: string, params?: unknown[]) => { asked += 1; return inside.query(text, params); }) as Db["query"] })), keep: false })) }, file, TODAY);
    expect(asked).toBeGreaterThan(8);
    for (let failing = 1; failing <= asked; failing++) {
      for (const real of [false, true]) { // a failure that only we see, and one that Postgres itself knows about
        let count = 0;
        const flaky = through((text, query, params) => (++count !== failing ? query(text, params) : real ? query("select 1 / 0") : Promise.reject(new Error("the connection was lost"))));
        const { refused } = await work(flaky, file, TODAY);
        expect(refused.join(" "), `question ${failing}`).toMatch(real ? /division by zero/ : /the connection was lost/);
      }
    }
    expect((await work(db, file, TODAY)).refused).toEqual([]);
  });

  it("leaves both checks alone when saving two items as twins fails", async () => {
    const [phone, other] = [goodItem({ twins: [] }), goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)], twins: [] })];
    await addItems(db, [phone, other], TODAY);
    await checkItems(db, [phone, other], TODAY);
    const failing = through((text, query, params) => (text.includes("insert into look_twins") ? Promise.reject(new Error("the connection was lost")) : query(text, params)));
    const report = await addItems(failing, [{ ...phone, twins: [{ maker: "Google", model: "Pixel 9" }] }], TODAY);
    expect(report.refused).toEqual([NOTHING, "Apple iPhone 15 Pro: the connection was lost."]);
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from looks where twins_checked_at is not null")).toEqual([{ n: 2 }]);
  });

  it("saves nothing when a twin has a wrong entry in the same file, also with a link or when the twin is saved", async () => {
    const twin = { maker: "Google", model: "Pixel 9" };
    const other = goodItem({ ...twin, pictures: [goodPicture(1)] });
    const refused = [NOTHING, 'Google Pixel 9: Unrecognized key.'];
    expect((await addItems(db, [goodItem({ twins: [{ ...twin, sourceUrl: "https://example.com/p9" }] }), { ...other, extra: 1 }], TODAY)).refused).toEqual(refused);
    await addItems(db, [other], TODAY);
    expect((await addItems(db, [goodItem({ twins: [twin] }), { ...other, extra: 1 }], TODAY)).refused).toEqual(refused);
  });

  it("saves nothing when one of two entries of a twin is wrong, in every order of the file", async () => {
    const twin = { maker: "Google", model: "Pixel 9" };
    const [a, b] = [goodItem({ twins: [twin] }), goodItem({ ...twin, pictures: [goodPicture(1)] })];
    for (const file of [[a, b, { ...b, extra: 1 }], [a, { ...b, extra: 1 }, b], [{ ...b, extra: 1 }, a, b]]) {
      const report = await addItems(db, file, TODAY);
      expect(report.refused).toContain('Google Pixel 9: Unrecognized key.');
      expect(report.refused.some((line) => line.startsWith("Apple"))).toBe(false);
    }
  });

  it("checks nothing of an item whose twin has a wrong entry in the same file", async () => {
    const twin = { maker: "Google", model: "Pixel 9" };
    const [a, b] = [goodItem({ twins: [twin] }), goodItem({ ...twin, pictures: [goodPicture(1)], twins: [{ maker: "Apple", model: "iPhone 15 Pro" }] })];
    await addItems(db, [a, b], TODAY);
    const report = await checkItems(db, [a, { ...b, extra: 1 }], TODAY);
    expect(report.checked).toEqual([]);
    expect(await db.query("select count(*)::int as n from looks where checked_at is not null or twins_checked_at is not null")).toEqual([{ n: 0 }]);
    expect((await checkItems(db, [a, b], TODAY)).refused).toEqual([]);
  });

  it("lists what can be read as wrong without a known category", async () => {
    const { refused } = await addItems(db, [goodItem({ category: "house", versions: [null, { details: null, prices: [goodPrice({ currency: "EUR" })] }] })], TODAY);
    expect(refused.some((line) => line.includes("version 1 of the file"))).toBe(true);
    expect(refused.some((line) => line.includes("version 2 of the file") && line.includes("details"))).toBe(true);
    expect(refused.some((line) => line.includes("currency"))).toBe(true);
  });

  it("lists what stands twice also in an item with an unknown field", async () => {
    const version = { details: { storage: "256 GB" }, prices: [goodPrice()] };
    const { refused } = await addItems(db, [{ ...goodItem({ versions: [version, version], twins: [{ maker: "apple", model: "iphone 15 pro" }] }), extra: 1 }], TODAY);
    expect(refused).toContain('Apple iPhone 15 Pro: Unrecognized key.');
    expect(refused).toContain("Apple iPhone 15 Pro, 256 GB: Appears twice in this item.");
    expect(refused.some((line) => line.endsWith("An item cannot be its own twin."))).toBe(true);
  });

  it("lists every wrong field of one entry, not only the first five", async () => {
    const report = await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [{}] }] })], TODAY);
    const line = report.refused.find((entry) => entry.includes("price:"))!;
    for (const field of ["condition", "lowCents", "highCents", "basis", "evidenceCount", "sourceUrl", "sourceName", "pricedOn"]) expect(line).toContain(field);
  });

  it("saves no twin when the entry of another twin is refused, and blames only that entry", async () => {
    const refusedTwin = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1, { width: 0 })] });
    const report = await addItems(db, [goodItem({ twins: [outside, { maker: "Google", model: "Pixel 9" }] }), refusedTwin], TODAY);
    expect(await db.query("select model from looks")).toEqual([]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
    expect(report.refused).toEqual([NOTHING, expect.stringMatching(/^Google Pixel 9, picture 00000000: width/)]);
  });

  it("check never confirms the price of a version that is spelled in another way", async () => {
    const item = (edition: string, prices: unknown[]) => goodItem({ category: "console", maker: "Sony", model: "PlayStation 5", twins: null, pictures: [picture(0)], versions: [{ details: { edition }, prices }] });
    await addItems(db, [item("Slim", [goodPrice()])], TODAY);
    await checkItems(db, [item("Slim", [])], TODAY);
    const before = await everything();
    await checkItems(db, [item("SLIM", [goodPrice()])], TODAY);
    expect(await everything()).toEqual(before);
    expect(await db.query("select checked_at from prices")).toEqual([{ checked_at: null }]);
  });

  it("check removes no picture when another entry contradicts itself", async () => {
    await addItems(db, [goodItem({ pictures: [picture(0), picture(1)] })], TODAY);
    const before = await everything();
    const shas = [picture(0), picture(1)].map(({ sha256 }) => sha256);
    const report = await checkItems(db, [goodItem({ pictures: [picture(0)], wrongPictures: shas })], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.removed).toEqual([]);
  });

  it("check confirms what is in the file, although the file leaves out a price nobody could confirm", async () => {
    await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice(), goodPrice({ condition: "new", basis: "retail" })] }] })], TODAY);
    const report = await checkItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice()] }] })], TODAY);
    expect(report.checked).toContain("Apple iPhone 15 Pro");
    expect(await db.query("select condition, checked_at is not null as checked from prices order by condition")).toEqual([{ condition: "new", checked: false }, { condition: "used", checked: true }]);
    expect(report.refused).toEqual([]);
    expect(formatReport(report)).toContain("Left out (1):");
    expect(report.leftOut).toEqual([expect.stringContaining("new price: Saved, but not in the file")]);
  });

  it("names each picture by the start of its sha256", async () => {
    const sha256 = "ab12cd34".padEnd(64, "0");
    await addItems(db, [goodItem({ pictures: [picture(0), picture(1, { sha256 })] })], TODAY);
    const report = await addItems(db, [goodItem({ pictures: [picture(0), picture(1, { sha256, width: 801 })] })], TODAY);
    expect(report.refused.slice(1)).toEqual([expect.stringMatching(/^Apple iPhone 15 Pro, picture ab12cd34: Different size/)]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["itself as a twin", { twins: [outside, { maker: "APPLE", model: "iphone 15  pro" }] }],
    ["a new twin without a link", { twins: [outside, { maker: "Google", model: "Pixel 9" }] }],
    ["another link for a saved twin", { twins: [{ ...outside, sourceUrl: "https://example.com/else" }] }],
  ])("a refused twin changes nothing about a checked item (%s)", async (_, wrong) => {
    const item = goodItem({ twins: [outside], pictures: [picture(0)] });
    await addItems(db, [item], TODAY);
    await checkItems(db, [item], TODAY);
    const before = await everything();
    const report = await addItems(db, [goodItem({ pictures: [picture(0, { url: "https://example.com/new.jpg" })], ...wrong })], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.refused[0]).toContain("Nothing was saved");
    expect(report.refused[1]).toContain("twin");
  });

  it("takes a twin without a link when it stands in the same file, in either order", async () => {
    const a = goodItem({ twins: [{ maker: "Google", model: "Pixel 9" }] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1)], twins: [{ maker: "Apple", model: "iPhone 15 Pro" }] });
    expect((await addItems(db, [a, b], TODAY)).refused).toEqual([]);
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 1 }]);
  });

  it.each(["Google Pixel 9, black phone", "iPhone 15 Pro by Apple", "Apple iPhone 15 Pros, blue phone", "Apple iPhone 15", "Apple iPhone 15 Pro+, blue phone", "Apple iPhone 15 Pro Max, blue phone", "Apple iPhone 15 Pro (blue)"])("refuses words that describe something else: %s", async (words) => {
    const report = await addItems(db, [named({ words })], TODAY);
    expect(report.refused[1]).toBe('Apple iPhone 15 Pro, name fingerprint: words must be "Apple iPhone 15 Pro", or begin with it and a comma.');
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
  });

  it.each(["Apple iPhone 15 Pro", "APPLE iPhone 15 Pro, blue phone", "Apple  iPhone 15 Pro , blue"])("takes words that begin with the name: %s", async (words) => {
    expect((await addItems(db, [named({ words })], TODAY)).refused).toEqual([]);
  });

  it("refuses the same picture twice in wrongPictures", async () => {
    await addItems(db, [goodItem({ pictures: [picture(0), picture(1)] })], TODAY);
    const before = await everything();
    const { sha256 } = picture(1);
    const report = await checkItems(db, [goodItem({ pictures: [picture(0)], wrongPictures: [sha256, sha256] })], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.removed).toEqual([]);
    expect(report.refused[1]).toContain("Appears twice in wrongPictures");
  });

  it("names a wrong picture by its sha256 and says everything that is wrong with it", async () => {
    const report = await addItems(db, [goodItem({ pictures: [picture(0, { sha256: "abcdef12".padEnd(64, "0"), width: 0, height: 0 })] })], TODAY);
    expect(report.refused[1]).toMatch(/^Apple iPhone 15 Pro, picture abcdef12: width .*, height /);
  });

  it("does not blame an item with a twin for a broken name elsewhere in the file", async () => {
    const pixel = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1)] });
    for (const broken of [{ maker: "Bad\u0000", model: "One" }, { maker: "Bad", model: "x".repeat(5_000) }, { maker: 5 }, null]) {
      const report = await addItems(db, [goodItem({ twins: [{ maker: "Google", model: "Pixel 9" }] }), pixel, broken], TODAY);
      expect(report.refused.length).toBeGreaterThan(1);
      expect(report.refused.filter((line) => /iPhone|Pixel/.test(line))).toEqual([]);
    }
  });

  it("gives the same result whichever of two twins stands first, also when one was saved as an outside twin with another link", async () => {
    const results = [];
    for (const turned of [false, true]) {
      await db.query("truncate looks cascade");
      await addItems(db, [goodItem({ twins: [{ maker: "Google", model: "Pixel 9", sourceUrl: "https://example.com/old" }] })], TODAY);
      const phone = goodItem({ twins: [{ maker: "Google", model: "Pixel 9", sourceUrl: "https://example.com/new" }] });
      const pixel = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1)] });
      const report = await addItems(db, turned ? [pixel, phone] : [phone, pixel], TODAY);
      results.push([report.refused, await db.query("select count(*)::int as n from look_twins"), await db.query("select count(*)::int as n from outside_twins")]);
    }
    expect(results[0]).toEqual(results[1]);
    expect(results[0]![0]).toEqual([]);
    expect(results[0]![1]).toEqual([{ n: 1 }]);
  });

  it("lists everything that is wrong, also behind something else that is wrong", async () => {
    const badPrice = { ...goodPrice(), currency: "EUR", highCents: undefined };
    const file = [
      goodItem({
        versions: [{ details: { storage: "bad" }, prices: [badPrice] }, { prices: [badPrice] }],
        pictures: [picture(1, { width: 0, fingerprint: [1, 2] })],
        words: "Something else", nameFingerprint: [1],
      }),
      goodItem({ category: "house", pictures: [picture(2, { height: 0 })] }),
    ];
    const { refused } = await addItems(db, file, TODAY);
    for (const part of [/version 1 of the file: storage/, /version 1 of the file, price: .*currency/, /version 2 of the file: details/, /version 2 of the file, price: .*highCents/,
      /picture 00000000: width/, /picture 00000000: fingerprint must be a list/, /words must be "Apple/, /nameFingerprint must be a list/, /category/, /picture 00000000: height/]) {
      expect(refused.filter((line) => part.test(line)), String(part)).toHaveLength(1);
    }
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
  });
});

describe("Round 10 fixes", () => {
  const picture = (n: number, overrides: Record<string, unknown> = {}) => goodPicture(n, overrides);
  const outside = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };

  it("1. saves nothing when a twin chain ends in a refused entry, and blames only that entry", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [picture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Sony", model: "Xperia 1" }], pictures: [picture(1)] });
    const c = goodItem({ maker: "Sony", model: "Xperia 1", pictures: [picture(2, { width: 0 })] });
    const report = await addItems(db, [a, b, c], TODAY);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(report.refused).toEqual([NOTHING, expect.stringMatching(/^Sony Xperia 1, picture 00000000: width/)]);
  });

  it("1. saves nothing, and keeps twins_checked_at, when a twin only fails while saving (picture used by another item)", async () => {
    const other = goodItem({ maker: "OnePlus", model: "12", pictures: [picture(5)] });
    await addItems(db, [other], TODAY);
    const a = goodItem({ maker: "Apple", model: "iPhone 15 Pro", pictures: [picture(0)] });
    await addItems(db, [a], TODAY);
    await checkItems(db, [a], TODAY);
    expect(await db.query("select twins_checked_at is not null as ok from looks where model = 'iPhone 15 Pro'")).toEqual([{ ok: true }]);

    const badTwin = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(5)] }); // sha already used by OnePlus 12
    const report = await addItems(db, [goodItem({ twins: [{ maker: "Google", model: "Pixel 9" }] }), badTwin], TODAY);
    expect(report.refused).toEqual([NOTHING, "Google Pixel 9, picture 00000000: This picture is already used by another item."]);
    expect(await db.query("select twins_checked_at is not null as ok from looks where model = 'iPhone 15 Pro'")).toEqual([{ ok: true }]);
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 0 }]);
  });

  it("1. changes nothing when a checked item gets a newer price alongside a refused twin in the same file", async () => {
    const item = goodItem({ twins: [outside], pictures: [picture(0)] });
    await addItems(db, [item], TODAY);
    await checkItems(db, [item], TODAY);
    const before = await everything();

    const updated = goodItem({
      twins: [outside, { maker: "Google", model: "Pixel 9" }],
      versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 49_000, pricedOn: "2026-12-23" })] }],
      pictures: [picture(0)],
    });
    const refusedTwin = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1, { width: 0 })] });
    const report = await addItems(db, [updated, refusedTwin], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.refused).toEqual([NOTHING, expect.stringMatching(/^Google Pixel 9, picture 00000000: width/)]);
  });

  it("2. refuses words in add when the item is already saved with a different spelling", async () => {
    const sony = { category: "headphones", maker: "Sony", model: "WH-1000XM5", twins: [], versions: [], pictures: [picture(0)] };
    await addItems(db, [sony], TODAY);
    const before = await everything();

    const wrongSpelling = { ...sony, model: "WH1000XM5", words: "Sony WH1000XM5, headphones", nameFingerprint: unitVector(511) };
    const refused = await addItems(db, [wrongSpelling], TODAY);
    expect(refused.refused).toContain('Sony WH1000XM5, name fingerprint: This item is saved as "Sony WH-1000XM5". Write its name and words like that.');
    expect(await everything()).toEqual(before);

    const rightSpelling = { ...sony, words: "Sony WH-1000XM5, headphones", nameFingerprint: unitVector(511) };
    expect((await addItems(db, [rightSpelling], TODAY)).refused).toEqual([]);
    expect((await checkItems(db, [rightSpelling], TODAY)).refused).toEqual([]);
  });

  it("3. lists everything wrong even next to an unknown field", async () => {
    const report = await addItems(
      db,
      [
        goodItem({
          extraTop: true,
          versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ currency: "EUR" })] }],
          pictures: [picture(0, { width: 0 })],
        }),
        goodItem({
          maker: "Google",
          model: "Pixel 9",
          versions: [{ details: { nonsense: "x" }, extraVersion: true, prices: [] }],
          twins: [{ maker: "bad@example.invalid", model: "Bad", extraTwin: true }],
        }),
        null,
      ],
      TODAY,
    );
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    // The item, the version, its details and the twin each have one.
    expect(report.refused.filter((r) => r.includes("Unrecognized key"))).toHaveLength(4);
    expect(report.refused.some((r) => r.includes("width"))).toBe(true);
    expect(report.refused.some((r) => r.includes("currency"))).toBe(true);
    expect(report.refused.some((r) => r.includes("maker"))).toBe(true);
    expect(report.refused.filter((r) => r.startsWith("Item 3:"))).toHaveLength(1);
  });
});

describe("round 11", () => {
  it("2. check confirms nothing when its twin's entry is refused for a missing link", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }, { maker: "Sony", model: "Xperia 1", sourceUrl: "https://example.com/xperia-1" }], pictures: [goodPicture(1)] });
    await addItems(db, [a, b], TODAY);

    const bMissingLink = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }, { maker: "Sony", model: "Xperia 1" }], pictures: [goodPicture(1)] });
    const report = await checkItems(db, [a, bMissingLink], TODAY);
    expect(report.refused.length).toBeGreaterThan(1);
    expect(report.refused.slice(1).every((r) => r.includes("Google Pixel 9") && (r.includes("Sony Xperia 1") || r.includes("Twins in file")))).toBe(true);
    expect(report.checked).toEqual([]);
    expect(await db.query("select checked_at, twins_checked_at from looks order by model")).toEqual([
      { checked_at: null, twins_checked_at: null },
      { checked_at: null, twins_checked_at: null },
    ]);
  });

  it("3. reports http sourceUrl, future date and too few listings even with an unknown category", async () => {
    const item = goodItem({
      category: "toaster",
      versions: [{
        details: { storage: "256 GB" },
        prices: [goodPrice({
          sourceUrl: "http://example.com/toaster",
          pricedOn: "2027-01-01",
          evidenceCount: 1,
          lowCents: 10,
          highCents: 20,
        })],
      }],
    });
    const report = await addItems(db, [item], TODAY);
    expect(report.refused.some((r) => r.includes("sourceUrl") && r.includes("https"))).toBe(true);
    expect(report.refused.some((r) => r.includes("pricedOn") && r.includes("future"))).toBe(true);
    expect(report.refused.some((r) => r.includes("evidenceCount") && r.includes("five sellers"))).toBe(true);
    expect(report.refused.some((r) => r.includes("not sensible"))).toBe(false);
  });

  it("4. lists currency, future date and too few listings together on one price", async () => {
    const item = goodItem({
      versions: [{
        details: { storage: "256 GB" },
        prices: [goodPrice({
          currency: "EUR",
          pricedOn: "2027-01-01",
          evidenceCount: 1,
        })],
      }],
    });
    const report = await addItems(db, [item], TODAY);
    expect(report.refused.some((r) => r.includes("currency"))).toBe(true);
    expect(report.refused.some((r) => r.includes("pricedOn") && r.includes("future"))).toBe(true);
    expect(report.refused.some((r) => r.includes("evidenceCount") && r.includes("five sellers"))).toBe(true);
  });
});

describe("round 12", () => {
  it("2. checks two similar products saved with different in one file without blocking each other", async () => {
    const plain = goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", versions: [], pictures: [] });
    const minus = goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", different: ["Glorious Model O Wireless"], versions: [], pictures: [] });
    expect((await addItems(db, [plain, minus], TODAY)).refused).toEqual([]);

    const report = await checkItems(db, [plain, minus], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.checked).toEqual(expect.arrayContaining(["Glorious Model O Wireless", "Glorious Model O- Wireless"]));
    expect(await db.query("select model, checked_at is not null as c, twins_checked_at is not null as t from looks order by model collate \"C\"")).toEqual([
      { model: "Model O Wireless", c: true, t: true },
      { model: "Model O- Wireless", c: true, t: true },
    ]);
  });

  it("3. keeps the twins checks of A and B when adding A with B and a refused new twin C", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }], pictures: [goodPicture(1)] });
    const other = goodItem({ maker: "OnePlus", model: "12", pictures: [goodPicture(5)] });
    await addItems(db, [a, b, other], TODAY);
    await checkItems(db, [a, b], TODAY);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks where model in ('iPhone 15', 'Pixel 9') order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: true },
    ]);

    const c = goodItem({ maker: "Sony", model: "Xperia 1", pictures: [goodPicture(5)] }); // sha already used by OnePlus 12
    const aWithBC = goodItem({
      maker: "Apple",
      model: "iPhone 15",
      twins: [{ maker: "Google", model: "Pixel 9" }, { maker: "Sony", model: "Xperia 1" }],
      pictures: [goodPicture(0)],
    });
    const report = await addItems(db, [aWithBC, c], TODAY);
    expect(report.refused).toEqual([NOTHING, "Sony Xperia 1, picture 00000000: This picture is already used by another item."]);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks where model in ('iPhone 15', 'Pixel 9') order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: true },
    ]);
  });

  it("4. names at least one of every pair of faults, and saves nothing", async () => {
    const similar = goodItem({ maker: "Apple", model: "iPhone 15", category: "phone", versions: [], pictures: [goodPicture(9)] });
    const wrongCat = goodItem({ maker: "Samsung", model: "Galaxy S24", category: "tablet", versions: [], pictures: [goodPicture(8)] });
    await addItems(db, [similar, wrongCat], TODAY);

    const faults: [string, Record<string, unknown>, RegExp][] = [
      ["unknown field", { extraField: true }, /Unrecognized key/],
      ["wrong picture", { pictures: [goodPicture(0, { width: 0 })] }, /picture 00000000: width/],
      ["duplicate version", { versions: [{ details: { storage: "256 GB" }, prices: [] }, { details: { storage: "256GB" }, prices: [] }] }, /256 GB: Appears twice/],
      ["missing twin link", { twins: [{ maker: "Nokia", model: "3310" }] }, /Nokia 3310: An outside twin needs a source link/],
      ["similar item", { model: "iPhone 15-", different: undefined }, /Similar items already exist/],
      ["wrong category", { maker: "Samsung", model: "Galaxy S24", category: "phone" }, /Saved under category tablet, not phone/],
      ["wrongPictures in add", { wrongPictures: ["a".repeat(64)] }, /wrongPictures: Only used with check/],
    ];

    for (let i = 0; i < faults.length; i++) {
      for (let j = i + 1; j < faults.length; j++) {
        const [nameA, patchA, matchA] = faults[i]!;
        const [nameB, patchB, matchB] = faults[j]!;
        // Skip impossible pairs that fight over the exact same field name (maker/model/category).
        if (nameA === "similar item" && nameB === "wrong category") continue;
        const item = goodItem({ ...patchA, ...patchB });
        const report = await addItems(db, [item], TODAY);
        const text = report.refused.join("\n");
        expect(matchA.test(text) || matchB.test(text), `${nameA} + ${nameB}:\n${text}`).toBe(true);
        expect(report.added, `${nameA} + ${nameB}`).toEqual([]);
      }
    }
  });
});

describe("round 13", () => {
  it("1a. saves no row in look_twins when A names B and C, B names A, and C uses a picture of another item, in every order", async () => {
    const orders = [
      [0, 1, 2], [0, 2, 1],
      [1, 0, 2], [1, 2, 0],
      [2, 0, 1], [2, 1, 0],
    ];
    for (const order of orders) {
      await db.query("truncate look_twins, outside_twins, fingerprints_models_1, name_fingerprints_models_1, reference_pictures, prices, versions, looks restart identity cascade");
      const other = goodItem({ maker: "OnePlus", model: "12", pictures: [goodPicture(5)] });
      await addItems(db, [other], TODAY);

      const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }, { maker: "Sony", model: "Xperia 1" }], pictures: [goodPicture(0)] });
      const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }], pictures: [goodPicture(1)] });
      const c = goodItem({ maker: "Sony", model: "Xperia 1", pictures: [goodPicture(5)] }); // sha already used by OnePlus 12
      const items = [a, b, c];
      const file = order.map((i) => items[i]!);

      const report = await addItems(db, file, TODAY);
      const tag = `order ${order.join(",")}`;
      expect(await db.query("select * from look_twins"), tag).toEqual([]);
      expect(report.refused, tag).toEqual([NOTHING, "Sony Xperia 1, picture 00000000: This picture is already used by another item."]);
    }
  });

  it("1b. undoes everything when saving the second of two twins fails in the middle", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }, { maker: "Nokia", model: "3310", sourceUrl: "https://example.com/nokia" }], pictures: [goodPicture(1)] });

    // The pair and the outside twin of b are asked for after the items and the twins of a are saved.
    const flaky = through((text, query, params) => (text.includes("insert into outside_twins") ? query("select 1 / 0 as boom") : query(text, params)));
    const report = await addItems(flaky, [a, b], TODAY);
    expect(report.refused).toEqual([NOTHING, "Google Pixel 9: division by zero."]);
    expect(await db.query("select * from look_twins")).toEqual([]);
    expect(await db.query("select * from outside_twins")).toEqual([]);
    expect(await db.query("select * from looks")).toEqual([]);
  });

  it("3. treats a twin with one wrong field as still a twin and omits missing-link/mismatch lines when link is wrong", async () => {
    const existing = goodItem({
      maker: "Apple",
      model: "iPhone 15",
      twins: [{ maker: "Nokia", model: "3310", sourceUrl: "https://example.com/nokia" }],
      pictures: [goodPicture(0)],
    });
    expect((await addItems(db, [existing], TODAY)).refused).toEqual([]);

    // add: wrong link -> reports sourceUrl error, NOT "needs a source link"
    const addWrongLink = goodItem({
      maker: "Google",
      model: "Pixel 9",
      twins: [{ maker: "Nokia", model: "3310", sourceUrl: "http://example.com/nokia" }],
      pictures: [goodPicture(1)],
    });
    const r1 = await addItems(db, [addWrongLink], TODAY);
    expect(r1.refused.join("\n")).toMatch(/sourceUrl must be an https link/);
    expect(r1.refused.join("\n")).not.toMatch(/needs a source link/);

    // add: own twin with wrong link -> sees both wrong link AND own twin
    const addOwnWrongLink = goodItem({
      maker: "Google",
      model: "Pixel 9",
      twins: [{ maker: "Google", model: "Pixel 9", sourceUrl: "http://example.com/pixel" }],
      pictures: [goodPicture(1)],
    });
    const r2 = await addItems(db, [addOwnWrongLink], TODAY);
    expect(r2.refused.join("\n")).toMatch(/sourceUrl must be an https link/);
    expect(r2.refused.join("\n")).toMatch(/An item cannot be its own twin/);

    // add: duplicate twin where one has an extra field -> sees both extra field AND Appears twice
    const addDupExtra = goodItem({
      maker: "Google",
      model: "Pixel 9",
      twins: [
        { maker: "Nokia", model: "3310", sourceUrl: "https://example.com/nokia" },
        { maker: "Nokia", model: "3310", sourceUrl: "https://example.com/nokia", extra: true },
      ],
      pictures: [goodPicture(1)],
    });
    const r3 = await addItems(db, [addDupExtra], TODAY);
    expect(r3.refused.join("\n")).toMatch(/Unrecognized key/);
    expect(r3.refused.join("\n")).toMatch(/Appears twice in this item/);

    // check: wrong link -> reports sourceUrl error, NOT "The link of ... is missing" and NOT "Twins in file do not match"
    const checkWrongLink = goodItem({
      maker: "Apple",
      model: "iPhone 15",
      twins: [{ maker: "Nokia", model: "3310", sourceUrl: "http://example.com/nokia" }],
      pictures: [goodPicture(0)],
    });
    const r4 = await checkItems(db, [checkWrongLink], TODAY);
    expect(r4.refused.join("\n")).toMatch(/sourceUrl must be an https link/);
    expect(r4.refused.join("\n")).not.toMatch(/The link of .* is missing/);
    expect(r4.refused.join("\n")).not.toMatch(/Twins in file do not match/);
  });

  it("4. reports Codex's guides case with both lines and every pair of single price faults true for all unreadable values", async () => {
    // Codex's case: guides, evidenceCount: 1, one more link, no sourceUrl -> both lines
    const codexItem = goodItem({
      versions: [{
        details: { storage: "256 GB" },
        prices: [{
          condition: "used",
          currency: "USD",
          lowCents: 10000,
          highCents: 11000,
          basis: "guides",
          evidenceCount: 1,
          moreSourceUrls: ["https://other.example/guide"],
          sourceName: "Guide",
          pricedOn: TODAY,
        }],
      }],
    });
    const codexReport = await addItems(db, [codexItem], TODAY);
    const codexText = codexReport.refused.join("\n");
    expect(codexText).toMatch(/sourceUrl/);
    expect(codexText).toMatch(/needs two independent price guides/);

    // Pairwise table of single price faults (each combined with each other, two by two)
    const faults: [string, Record<string, unknown>, RegExp | null][] = [
      ["currency", { currency: "EUR" }, /currency/],
      ["bad sourceUrl", { sourceUrl: "http://example.com/item" }, /sourceUrl/],
      ["future pricedOn", { pricedOn: "2027-01-01" }, /pricedOn.*future/],
      ["low evidenceCount", { evidenceCount: 1 }, /evidenceCount.*five sellers/],
      ["too low lowCents", { lowCents: 100 }, /lowCents.*not sensible/],
      ["inverted highCents", { highCents: 50 }, /highCents.*below the low price/],
      ["bad provider", { provider: "unknown" }, /provider/],
      ["bad sourceName", { sourceName: "" }, /sourceName/],
    ];
    const basePrice = () => goodPrice({
      condition: "used",
      basis: "listings",
      evidenceCount: 5,
      lowCents: 10000,
      highCents: 12000,
      sourceUrl: "https://example.com/item",
      moreSourceUrls: [],
      provider: "web",
      pricedOn: TODAY,
    });
    // Expected rules that still hold for every candidate value of the partner field:
    const skipped = new Set<string>([
      "low evidenceCount+lowCents",
      "inverted highCents+too low lowCents",
    ]);
    for (let i = 0; i < faults.length; i++) {
      for (let j = i + 1; j < faults.length; j++) {
        const [nameA, patchA, matchA] = faults[i]!;
        const [nameB, patchB, matchB] = faults[j]!;
        const price = { ...basePrice(), ...patchA, ...patchB };
        const item = goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [price] }] });
        const report = await addItems(db, [item], TODAY);
        const text = report.refused.join("\n");
        const pair = `${nameA} + ${nameB}`;
        if (matchA && !skipped.has(`${nameA}+${nameB}`)) expect(text, `${pair} (first)`).toMatch(matchA);
        if (matchB && !skipped.has(`${nameB}+${nameA}`)) expect(text, `${pair} (second)`).toMatch(matchB);
        expect(report.added, pair).toEqual([]);
      }
    }
  });
});

describe("round 14", () => {
  const p = (storage: string, overrides: Record<string, unknown> = {}) => ({ details: { storage }, prices: [goodPrice(overrides)] });
  /** Counts the questions, so a wrong part that reaches the database shows. */
  const counting = () => {
    const seen = { questions: 0, db: through((text, query, params) => { seen.questions += 1; return query(text, params); }) };
    return seen;
  };

  it("1. refuses every entry of an item that stands twice in a file, before anything is saved, and a checked price stays", async () => {
    const nokia = (link: string) => [{ maker: "Nokia", model: "3310", sourceUrl: `https://example.com/${link}` }];
    await addItems(db, [goodItem()], TODAY);
    await checkItems(db, [goodItem()], TODAY);
    const before = await everything();
    const newer = { lowCents: 46_000, pricedOn: "2026-12-24" };
    const file = [
      goodItem({ twins: nokia("one"), versions: [p("256 GB", newer)] }),
      goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] }),
      goodItem({ maker: "APPLE", model: "iPhone-15 Pro", twins: nokia("two"), versions: [] }),
    ];
    for (const run of [addItems, checkItems]) {
      const { refused, refreshed } = await run(db, [file[0], file[2]], TODAY);
      expect(refreshed).toEqual([]);
      expect(refused.filter((line) => line.includes("stands twice in this file (entries 1 and 2)"))).toHaveLength(2);
      expect(await everything()).toEqual(before);
    }
    const report = await addItems(db, file, TODAY);
    expect(report.refused).toEqual([
      NOTHING,
      "Apple iPhone 15 Pro: This item stands twice in this file (entries 1 and 3).",
      "APPLE iPhone-15 Pro: This item stands twice in this file (entries 1 and 3).",
    ]);
    expect(await everything()).toEqual(before);
    expect(await db.query("select low_cents, checked_at is not null as checked from prices order by id limit 1")).toEqual([{ low_cents: 45_000, checked: true }]);
  });

  it("1. counts an entry with another fault too", async () => {
    const wrong = await addItems(db, [goodItem(), { ...goodItem(), extra: 1 }, goodItem({ category: "house" })], TODAY);
    expect(wrong.refused.filter((line) => line.includes("stands twice in this file (entries 1, 2 and 3)"))).toHaveLength(3);
  });

  it("2. check confirms neither of two entries for one phone, and blames nothing else", async () => {
    await addItems(db, [goodItem({ versions: [p("128 GB"), p("256 GB")] })], TODAY);
    const before = await everything();
    const report = await checkItems(db, [goodItem({ versions: [p("128 GB")] }), goodItem({ versions: [p("256 GB")] })], TODAY);
    expect(report.refused).toEqual([NOTHING, ...Array(2).fill("Apple iPhone 15 Pro: This item stands twice in this file (entries 1 and 2).")]);
    expect(report.checked).toEqual([]);
    expect(await everything()).toEqual(before);
  });

  it("3. a version with invalid details is not a version without details, and asks the database nothing", async () => {
    await addItems(db, [goodItem({ versions: [{ details: {}, prices: [goodPrice()] }] })], TODAY);
    const older = goodPrice({ lowCents: 46_000, pricedOn: "2026-12-01" });
    const wrong = { details: { storage: "bad" }, prices: [older] };
    for (const run of [addItems, checkItems]) {
      const { refused } = await run(db, [goodItem({ versions: [wrong] })], TODAY);
      expect(refused).toEqual([NOTHING, expect.stringContaining("version 1 of the file: storage must be a capacity")]);
      const [one, many] = [counting(), counting()];
      await run(one.db, [goodItem({ versions: [wrong] })], TODAY);
      await run(many.db, [goodItem({ versions: Array(100).fill(wrong) })], TODAY);
      expect(many.questions).toBe(one.questions);
    }
  });

  const linesOf = async (overrides: Record<string, unknown>) => (await addItems(db, [goodItem(overrides)], TODAY)).refused.join("\n");
  const linesOfPrice = (overrides: Record<string, unknown>) => linesOf({ versions: [p("256 GB", overrides)] });

  it("4. judges the readable links of a price next to a wrong one", async () => {
    const text = await linesOfPrice({ moreSourceUrls: ["https://auto.dev/p", "http://example.com/bad"] });
    expect(text).toContain("moreSourceUrls.1 must be an https link");
    expect(text).toContain("Auto.dev sources must use the auto.dev provider");
    const many = Array.from({ length: 19 }, (_, i) => `https://example.com/${i}`);
    expect(await linesOfPrice({ moreSourceUrls: [...many, "https://auto.dev/p", "https://example.com/last"] })).toMatch(/moreSourceUrls Too big.*Auto\.dev sources must/);
    expect(await linesOfPrice({ moreSourceUrls: [...many, "http://example.com/bad"] })).not.toContain("Too big");
  });

  it("4. sees what stands twice, whatever else is wrong with it", async () => {
    const twice = await linesOf({ pictures: [goodPicture(0), { ...goodPicture(0), extra: 1 }] });
    expect(twice).toContain("Unrecognized key");
    expect(twice).toContain("picture 00000000: Appears twice in this item.");
    expect(await linesOf({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice(), goodPrice({ currency: "EUR" })] }] })).toContain("used price: Appears twice in this item.");
    const both = await checkItems(db, [goodItem({ pictures: [goodPicture(0, { width: 0 })], wrongPictures: [goodPicture(0).sha256] })], TODAY);
    expect(both.refused.join("\n")).toContain("Listed in both pictures and wrongPictures");
  });

  it("4. an unknown category hides no rule about names, and a wrong number in wrongPictures not that add takes none", async () => {
    const text = await linesOf({ category: "house", twins: [{ maker: "APPLE", model: "iPhone 15 Pro" }] });
    expect(text).toContain("category");
    expect(text).toContain("An item cannot be its own twin.");
    expect(await linesOf({ category: "house", maker: "Sony 555", model: "0199" })).toContain("model looks like a phone, card or social security number");
    expect(await linesOf({ wrongPictures: ["not-a-sha"] })).toContain("wrongPictures: Only used with check.");
  });

  it("4. a price that no value of an unreadable field could save is refused for it too", async () => {
    expect(await linesOfPrice({ lowCents: 9_000_000, highCents: "x" })).toContain("lowCents is not sensible for a phone");
    expect(await linesOfPrice({ lowCents: "x", highCents: 50 })).toContain("lowCents is not sensible for a phone");
    // What another value could still make right is not blamed.
    expect(await linesOfPrice({ evidenceCount: 0 })).not.toContain("five sellers");
    expect(await linesOfPrice({ basis: "x", evidenceCount: 2 })).not.toMatch(/five sellers|two independent/);
  });

  it("check blames only what is wrong when a picture, twin or list cannot be read", async () => {
    const outside = { maker: "Nokia", model: "3310", sourceUrl: "https://example.com/3310" };
    await addItems(db, [named({ twins: [outside] })], TODAY);
    for (const wrong of [
      { pictures: [goodPicture(0, { sha256: "A" })] }, { pictures: "none" }, { twins: [{ ...outside, maker: "" }] },
      { twins: [{ ...outside, sourceUrl: "http://example.com" }] }, { words: 5 }, { nameFingerprint: [1] },
    ]) {
      const { refused } = await checkItems(db, [named({ twins: [outside], ...wrong })], TODAY);
      expect(refused.filter((line) => !line.endsWith(NOTHING)), JSON.stringify(wrong).slice(0, 80)).toHaveLength(1);
    }
  });
});

describe("round 15", () => {
  const exec = promisify(execFile);

  it("1. saves nothing when a twin in the same file has a wrong category, leaving twins and twins_checked_at unchanged", async () => {
    const iphone = goodItem({ maker: "Apple", model: "iPhone 15", twins: [], pictures: [goodPicture(0)] });
    const pixel = goodItem({ maker: "Google", model: "Pixel 9", twins: [], pictures: [goodPicture(1)] });
    expect((await addItems(db, [iphone, pixel], TODAY)).refused).toEqual([]);
    expect((await checkItems(db, [iphone, pixel], TODAY)).refused).toEqual([]);
    const before = await everything();

    const report = await addItems(
      db,
      [
        { ...iphone, twins: [{ maker: "Google", model: "Pixel 9" }] },
        { ...pixel, category: "tablet" },
      ],
      TODAY,
    );
    expect(report.refused).toEqual([NOTHING, "Google Pixel 9: Saved under category phone, not tablet."]);
    expect(await db.query("select * from look_twins")).toEqual([]);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: true },
    ]);
    expect(await everything()).toEqual(before);
  });

  it("1. saves and confirms nothing when one entry of a chain of twins is wrong, and blames only that one, in add and check", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [], pictures: [goodPicture(1)] });
    const c = goodItem({ maker: "Sony", model: "Xperia 1", twins: [], pictures: [goodPicture(2)] });
    const d = goodItem({ maker: "OnePlus", model: "12", twins: [], pictures: [goodPicture(3)] });
    expect((await addItems(db, [a, b, c, d], TODAY)).refused).toEqual([]);
    expect((await checkItems(db, [a, b, c, d], TODAY)).refused).toEqual([]);

    // Reverse direction + chain: A (wrong category) names B, B names C (C has twins: []).
    const addReport = await addItems(
      db,
      [
        { ...a, category: "tablet", twins: [{ maker: "Google", model: "Pixel 9" }] },
        { ...b, twins: [{ maker: "Sony", model: "Xperia 1" }] },
        c,
        { ...d, versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 49_000, pricedOn: "2026-12-23" })] }] },
      ],
      TODAY,
    );
    expect(addReport.refused).toEqual([NOTHING, "Apple iPhone 15: Saved under category phone, not tablet."]);
    expect((await db.query<{ ok: boolean }>("select twins_checked_at is not null as ok from looks where model in ('iPhone 15', 'Pixel 9', 'Xperia 1') order by model collate \"C\"")).map((r) => r.ok)).toEqual([true, true, true]);
    expect(await db.query<{ n: number }>("select count(*)::int as n from look_twins")).toEqual([{ n: 0 }]);

    // check: B (wrong category) names C, C is unchecked in DB with no twins in file -> neither is confirmed.
    await db.query("update looks set checked_at = null, twins_checked_at = null where model in ('Pixel 9', 'Xperia 1')");
    const checkReport = await checkItems(db, [{ ...b, category: "tablet", twins: [{ maker: "Sony", model: "Xperia 1" }] }, { ...c, twins: [] }], TODAY);
    expect(checkReport.refused).toEqual([NOTHING, "Google Pixel 9: Saved under category phone, not tablet."]);
    expect(await db.query("select model, checked_at, twins_checked_at from looks where model in ('Pixel 9', 'Xperia 1') order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", checked_at: null, twins_checked_at: null },
      { model: "Xperia 1", checked_at: null, twins_checked_at: null },
    ]);
  });

  it("1. does not refuse an item because of a twin that is only in the database, not in the file", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [], pictures: [goodPicture(1)] });
    expect((await addItems(db, [a, b], TODAY)).refused).toEqual([]);
    const onlyA = await addItems(db, [{ ...a, versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 49_000, pricedOn: "2026-12-23" })] }] }], TODAY);
    expect(onlyA.refused).toEqual([]);
    expect(onlyA.refreshed).toContain("Apple iPhone 15, 256 GB, used price");
  });

  it("2. checks all readable links in moreSourceUrls even when there are more than 20", async () => {
    const distinct = Array.from({ length: 20 }, (_, i) => `https://s${i}.example.com/p`);
    const report = await addItems(
      db,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ moreSourceUrls: [...distinct, "https://auto.dev/p"] })] }] })],
      TODAY,
    );
    const text = report.refused.join("\n");
    expect(text).toContain("moreSourceUrls Too big");
    expect(text).toContain("provider Auto.dev sources must use the auto.dev provider");
  });

  it("3. fingerprint-names.py does not overwrite target.part and cleans up its temp file on failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pricey-fp-"));
    try {
      const source = join(dir, "in.json");
      const target = join(dir, "out.json");
      const existingPart = join(dir, "out.json.part");
      writeFileSync(source, JSON.stringify([{ category: "phone", maker: "Apple", model: "iPhone 15" }]));
      writeFileSync(existingPart, "keep me");

      const script = [
        "import importlib.util, os, sys",
        "spec = importlib.util.spec_from_file_location('fp', 'scripts/fingerprint-names.py')",
        "fp = importlib.util.module_from_spec(spec)",
        "spec.loader.exec_module(fp)",
        "vec = [0.0] * 512; vec[0] = 1.0",
        "fp.load_model = lambda path: (lambda s: 5, lambda s: fp.FIXED_NUMBERS + [0.0] * (512 - len(fp.FIXED_NUMBERS)) if s == fp.FIXED_LINE else vec, 32)",
        "mode, src, dst = sys.argv[1], sys.argv[2], sys.argv[3]",
        "if mode == 'fail':",
        "    def boom(a, b): raise OSError('replace failed')",
        "    os.replace = boom",
        "fp.main(src, dst, 'unused')",
      ].join("\n");

      const { readFileSync, readdirSync } = await import("node:fs");
      const pyScript = join(dir, "run.py");
      writeFileSync(pyScript, script);
      await exec("/bin/sh", ["-c", `python3 "$1" "$2" "$3" "$4"`, "--", pyScript, "ok", source, target]);
      expect(readFileSync(existingPart, "utf8")).toBe("keep me");
      expect(JSON.parse(readFileSync(target, "utf8"))[0].words).toBe("Apple iPhone 15, phone");
      expect(readdirSync(dir).sort()).toEqual(["in.json", "out.json", "out.json.part", "run.py"]);

      let failed = false;
      try {
        await exec("/bin/sh", ["-c", `python3 "$1" "$2" "$3" "$4"`, "--", pyScript, "fail", source, target]);
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
      expect(readFileSync(existingPart, "utf8")).toBe("keep me");
      expect(readdirSync(dir).sort()).toEqual(["in.json", "out.json", "out.json.part", "run.py"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

type Facts = Record<string, unknown>;
type StateOf = {
  category: string; checked: boolean; twinsChecked: boolean; words: [string, string] | null; twins: string[]; outside: Record<string, string>;
  versions: Record<string, { checked: boolean; prices: Record<string, Facts & { checked: boolean }> }>;
  pictures: Record<string, { url: string; credit: string | null; width: number; height: number; numbers: string }>;
};
/** What is saved, by name and without IDs and times, so two databases can be compared. */
type State = Record<string, StateOf>;

const versionName = (details: Record<string, string>) => Object.values(details).join(" ") || "unknown version";
async function saved(): Promise<State> {
  const state: State = {};
  const label = "l.maker || ' ' || l.model as item";
  for (const { item, category, checked, twinsChecked } of await db.query<Facts & { item: string; category: string; checked: boolean; twinsChecked: boolean }>(`select ${label}, category, checked_at is not null as checked, twins_checked_at is not null as "twinsChecked" from looks l`)) {
    state[item] = { category, checked, twinsChecked, words: null, twins: [], outside: {}, versions: {}, pictures: {} };
  }
  const name = (details: Record<string, string>) => ["year", "trim", "chip", "memory", "storage", "edition"].flatMap((field) => details[field] ?? []).join(" ") || "unknown version";
  for (const { item, details, checked } of await db.query<{ item: string; details: Record<string, string>; checked: boolean }>(`select ${label}, v.details, v.checked_at is not null as checked from versions v join looks l on l.id = v.look_id`)) {
    state[item]!.versions[name(details)] = { checked, prices: {} };
  }
  for (const { item, details, condition, ...facts } of await db.query<Facts & { item: string; details: Record<string, string>; condition: string; checked: boolean }>(`select ${label}, v.details, p.condition, p.checked_at is not null as checked,
    low_cents as "lowCents", high_cents as "highCents", basis, evidence_count as "evidenceCount", source_url as "sourceUrl", source_name as "sourceName", source_credit as "sourceCredit",
    more_source_urls as "moreSourceUrls", provider, priced_on as "pricedOn" from prices p join versions v on v.id = p.version_id join looks l on l.id = v.look_id`)) {
    state[item]!.versions[name(details)]!.prices[condition] = facts as Facts & { checked: boolean };
  }
  for (const { item, sha256, ...facts } of await db.query<StateOf["pictures"][string] & { item: string; sha256: string }>(`select ${label}, r.sha256, r.url, r.credit, r.width, r.height, f.numbers::text as numbers
    from reference_pictures r join looks l on l.id = r.look_id left join fingerprints_models_1 f on f.picture_id = r.id`)) state[item]!.pictures[sha256] = facts;
  for (const { item, words, numbers } of await db.query<{ item: string; words: string; numbers: string }>(`select ${label}, n.words, n.numbers::text as numbers from name_fingerprints_models_1 n join looks l on l.id = n.look_id`)) state[item]!.words = [words, numbers];
  for (const { item, other } of await db.query<{ item: string; other: string }>(`select ${label}, o.maker || ' ' || o.model as other from look_twins t join looks l on l.id in (t.look_id, t.twin_id) join looks o on o.id = t.look_id + t.twin_id - l.id`)) state[item]!.twins.push(other);
  for (const { item, other, link } of await db.query<{ item: string; other: string; link: string }>(`select ${label}, o.maker || ' ' || o.model as other, o.source_url as link from outside_twins o join looks l on l.id = o.look_id`)) state[item]!.outside[other] = link;
  for (const { twins } of Object.values(state)) twins.sort();
  return state;
}

// What a right file must leave behind, worked out here from SPEC.md and tasks/T-003.md, without any code of the tool.
type FileItem = {
  category: string; maker: string; model: string; words?: string; nameFingerprint?: number[]; twins: Facts[] | null; wrongPictures?: string[];
  versions: { details: Record<string, string>; prices: Facts[] }[]; pictures?: Facts[];
};
type ModelLines = Record<"added" | "refreshed" | "checked" | "unchanged" | "removed" | "leftOut", string[]>;
const modelLines = (): ModelLines => ({ added: [], refreshed: [], checked: [], unchanged: [], removed: [], leftOut: [] });
const sorted = <T extends object>(report: T) => Object.fromEntries(Object.entries(report).map(([key, lines]) => [key, [...(lines as string[])].sort()]));
const nameIn = (named: Facts) => `${String(named.maker)} ${String(named.model)}`;

function expectedAdd(before: State, file: unknown[]) {
  const state = structuredClone(before);
  const lines = modelLines();
  const items = file as FileItem[];
  for (const item of items) {
    const label = nameIn(item);
    lines[state[label] ? "unchanged" : "added"].push(label);
    const look = state[label] ??= { category: item.category, checked: false, twinsChecked: false, words: null, twins: [], outside: {}, versions: {}, pictures: {} };
    for (const { details, prices } of item.versions) {
      const version = versionName(details);
      lines[look.versions[version] ? "unchanged" : "added"].push(`${label}, ${version}`);
      const kept = look.versions[version] ??= { checked: false, prices: {} };
      for (const { condition, currency: _, ...facts } of prices) {
        void _;
        const old = kept.prices[String(condition)];
        const same = old && old.pricedOn === facts.pricedOn;
        lines[same ? "unchanged" : old ? "refreshed" : "added"].push(`${label}, ${version}, ${String(condition)} price`);
        if (!same) kept.prices[String(condition)] = { sourceCredit: null, ...facts, checked: false };
      }
    }
    let news = false;
    for (const picture of item.pictures ?? []) {
      const sha256 = String(picture.sha256);
      const old = look.pictures[sha256];
      const next = { url: String(picture.url), credit: (picture.credit as string | undefined) ?? old?.credit ?? null, width: Number(picture.width), height: Number(picture.height), numbers: JSON.stringify(picture.fingerprint) };
      const same = old && old.url === next.url && old.credit === next.credit;
      lines[same ? "unchanged" : old ? "refreshed" : "added"].push(`${label}, picture ${sha256.slice(0, 8)}`);
      if (same) continue;
      look.pictures[sha256] = next;
      news = true;
    }
    if (item.words) {
      lines[look.words ? "unchanged" : "added"].push(`${label}, name fingerprint`);
      if (!look.words) news = true;
      look.words ??= [item.words, JSON.stringify(item.nameFingerprint)];
    }
    if (news) look.checked = look.twinsChecked = false;
  }
  for (const item of items) {
    const label = nameIn(item);
    const look = state[label]!;
    for (const twin of item.twins ?? []) {
      const other = nameIn(twin);
      const old = look.twins.includes(other) || other in look.outside;
      lines[old ? "unchanged" : "added"].push(`${label}, twin ${other}`);
      if (old) continue;
      look.twinsChecked = false;
      if (!state[other]) { look.outside[other] = String(twin.sourceUrl); continue; }
      state[other].twinsChecked = false;
      look.twins = [...look.twins, other].sort();
      state[other].twins = [...state[other].twins, label].sort();
    }
  }
  return { state, lines };
}

function expectedCheck(before: State, file: unknown[]) {
  const state = structuredClone(before);
  const lines = modelLines();
  const confirm = (thing: { checked: boolean }, line: string) => { lines[thing.checked ? "unchanged" : "checked"].push(line); thing.checked = true; };
  for (const item of file as FileItem[]) {
    const label = nameIn(item);
    const look = state[label]!;
    for (const sha of item.wrongPictures ?? []) { lines.removed.push(`${label}, picture ${sha.slice(0, 8)}`); delete look.pictures[sha]; }
    confirm(look, label);
    for (const { details, prices } of item.versions) {
      const version = versionName(details);
      confirm(look.versions[version]!, `${label}, ${version}`);
      for (const { condition } of prices) confirm(look.versions[version]!.prices[String(condition)]!, `${label}, ${version}, ${String(condition)} price`);
    }
    for (const [version, { checked, prices }] of Object.entries(look.versions)) {
      const left = [...(checked ? [] : [`${label}, ${version}`]), ...Object.entries(prices).filter(([, price]) => !price.checked).map(([condition]) => `${label}, ${version}, ${condition} price`)];
      lines.leftOut.push(...left.map((line) => `${line}: Saved, but not in the file, so it stays unchecked.`));
    }
    if (!item.twins) continue;
    lines[look.twinsChecked ? "unchanged" : "checked"].push(`${label}, twins check`);
    look.twinsChecked = true;
  }
  return { state, lines };
}

describe("round 16", () => {
  const outside = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };
  const iphone = (overrides: Facts = {}) => goodItem(overrides);
  const pixel = (overrides: Facts = {}) => goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)], ...overrides });
  const toPixel = { maker: "Google", model: "Pixel 9" };
  const priced = (lowCents: number, pricedOn: string) => ({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents, pricedOn })] }] });
  const bare = { versions: [], pictures: [] };

  it.each([["add", addItems], ["check", checkItems]] as const)("%s takes the lock before it asks anything else", async (_, work) => {
    const asked: [string, unknown[] | undefined][] = [];
    await work(through((text, query, params) => { asked.push([text, params]); return query(text, params); }), [iphone()], TODAY);
    expect(asked[0]).toEqual(["select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]]);
  });

  it("says that nobody knows when the answer to the end is lost, and running the file again is safe either way", async () => {
    for (const arrived of [true, false]) {
      await db.query("truncate looks, look_twins cascade");
      const lost: OnWhole = { whole: async (work) => {
        await db.whole(async (inside) => ({ ...(await work(inside)), keep: arrived }));
        throw new Error("postgres://u:secret@h/db went away");
      } };
      const report = await addItems(lost, [iphone()], TODAY);
      expect(report).toMatchObject({ added: [], recognition: [], refused: [expect.stringMatching(/^File: It is not known whether this file was saved: \(database address\) went away\. Run it again\. That is safe/)] });
      const again = await addItems(db, [iphone()], TODAY);
      expect(again.refused).toEqual([]);
      expect(again[arrived ? "unchanged" : "added"]).toContain("Apple iPhone 15 Pro");
      expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 1 }]);
    }
  });

  it("gives a report with everything it knows when there is no database at all", async () => {
    const none: OnWhole = { whole: async () => { throw new Error("cannot reach postgres://u:secret@h/db now"); } };
    expect((await addItems(none, [iphone({ extra: 1 })], TODAY)).refused).toEqual([NOTHING, "File: cannot reach (database address) now.", 'Apple iPhone 15 Pro: Unrecognized key.']);
  });

  it("refuses a file that is no list, and takes an empty one", async () => {
    expect((await addItems(db, { items: [] }, TODAY)).refused).toEqual([NOTHING, "File: Expected a list of items."]);
    expect(formatReport(await addItems(db, [], TODAY))).toBe("");
  });

  it("sees what one entry of a file does to the next: a similar name, and the same picture", async () => {
    const similar = await addItems(db, [goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", ...bare }), goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", ...bare })], TODAY);
    expect(similar.refused).toEqual([NOTHING, "Glorious Model O- Wireless: Similar items already exist: Glorious Model O Wireless."]);
    expect((await addItems(db, [iphone(), pixel({ pictures: [goodPicture(0)] })], TODAY)).refused).toEqual([NOTHING, "Google Pixel 9, picture 00000000: This picture is already used by another item."]);
  });

  const split = (category: string, details: Facts, overrides: Facts = {}) =>
    ({ category, maker: "Acme", model: "Alpha 1234", twins: null, versions: [{ details, prices: [] }], ...overrides });
  const TOGETHER = "Acme Alpha 1234, version 1 of the file: maker, model and version together looks like a phone, card or social security number.";

  it.each([
    ["headphones", { edition: "5678" }], ["laptop", { chip: "5678", memory: "16 GB" }], ["keyboard", { switches: "5678", layout: "ISO" }], ["console", { edition: "5678", storage: "1 TB" }],
    ["camera", { lens: "5678" }], ["watch", { reference: "5678", material: "gold" }], ["sneaker", { colourway: "5678" }], ["car", { year: "2020", trim: "5678" }], ["other", { edition: "5678", size: "XL" }],
  ])("reads maker, model and version of a %s together, in add and check", async (category, details) => {
    for (const work of [addItems, checkItems]) expect((await work(db, [split(category, details)], TODAY)).refused).toEqual([NOTHING, TOGETHER]);
  });

  it("lets the fields with a fixed form stay out of that, as decision 0005 says", async () => {
    const right = [split("laptop", { chip: "M4", memory: "16 GB", storage: "512 GB" }), split("car", { year: "2020", trim: "TRD Off-Road", mileage: "30,000 to 60,000" }, { model: "Beta" }), split("other", { size: "1234 x 5678 mm" }, { model: "Gamma 12" })];
    expect((await addItems(db, right, TODAY)).refused).toEqual([]);
  });

  it("reads words, and the maker and model of a twin, together too", async () => {
    const words = await addItems(db, [split("other", {}, { words: "Acme Alpha 1234, 5678", nameFingerprint: unitVector(0) })], TODAY);
    expect(words.refused[1]).toMatch(/name fingerprint: words .*looks like a phone, card or social security number/);
    const twin = await addItems(db, [split("other", {}, { twins: [{ maker: "Acme 555", model: "0199", sourceUrl: "https://example.com/a" }] })], TODAY);
    expect(twin.refused[1]).toMatch(/twin 1 of the file: model looks like a phone, card or social security number/);
  });

  it.each([["add", addItems], ["check", checkItems]] as const)("%s gives the database no text that did not pass its own check, so no entry spoils a question about another", async (mode, work) => {
    const bads = ["\u0000", "\ud800"];
    const twins = [outside];
    const version = { details: { storage: "256 GB" }, prices: [goodPrice()] };
    const spoiled = bads.flatMap((bad) => [
      { model: `Bad${bad}` }, { maker: `Bad${bad}` }, { category: bad }, { [bad]: 1 }, { different: [bad], extra: 1 }, { wrongPictures: [bad] }, { words: `Apple${bad}`, nameFingerprint: unitVector(0) },
      { twins: [{ ...outside, model: bad }] }, { twins: [{ ...outside, sourceUrl: `https://example.com/${bad}` }] }, { twins: [{ ...outside, [bad]: 1 }] },
      { versions: [{ ...version, details: { storage: bad } }] }, { versions: [{ ...version, details: { [bad]: "x" } }] }, { versions: [{ ...version, prices: [goodPrice({ sourceName: bad })] }] },
      { pictures: [goodPicture(3, { credit: bad })] }, { pictures: [goodPicture(3, { sha256: bad })] },
    ]).map((wrong, i) => iphone({ model: `iPhone ${i + 20}`, twins, pictures: [], ...wrong }));
    if (mode === "check") await addItems(db, [pixel()], TODAY);
    // What is wrong with this one only the database shows.
    const other = mode === "add" ? pixel({ twins: [{ maker: "Nokia", model: "3310" }] }) : pixel({ twins });
    const reason = mode === "add" ? "Google Pixel 9, twin Nokia 3310: An outside twin needs a source link." : "Google Pixel 9, twins check: Twins in file do not match the twins saved in the database.";
    for (const file of [...spoiled.map((wrong) => [wrong, other]), [...spoiled, other]]) {
      const given: string[] = [];
      const watched = through((text, query, params) => { given.push(JSON.stringify(params ?? [])); return query(text, params); });
      const { refused } = await work(watched, file, TODAY);
      expect(refused, JSON.stringify(file[0])).toContain(reason);
      expect(refused.some((line) => line.startsWith("File:"))).toBe(false);
      expect(refused.length).toBeGreaterThan(file.length);
      expect(given.filter((text) => /u0000|ud800/.test(text))).toEqual([]);
    }
  });

  type Run = [typeof add, Facts[]];
  const words = (color: string) => named({ words: `Apple iPhone 15 Pro, ${color} phone` });
  const races: [string, Facts[], Run, Run][] = [
    ["a picture is added, then the old ones are checked", [iphone()], [add, [iphone({ pictures: [goodPicture(0), goodPicture(1)] })]], [check, [iphone()]]],
    ["an item is checked, then it gets a picture", [iphone()], [check, [iphone()]], [add, [iphone({ pictures: [goodPicture(0), goodPicture(1)] })]]],
    ["a twin is added, then none is confirmed", [iphone(), pixel()], [add, [iphone({ twins: [toPixel] })]], [check, [iphone()]]],
    ["no twin is confirmed, then one is added", [iphone(), pixel()], [check, [iphone(), pixel()]], [add, [iphone({ twins: [toPixel] })]]],
    ["an outside twin is added, then none is confirmed", [iphone()], [add, [iphone({ twins: [outside] })]], [check, [iphone()]]],
    ["a price is replaced, then the old one is checked", [iphone()], [add, [iphone(priced(49_000, "2026-12-22"))]], [check, [iphone()]]],
    ["a newer price comes before an older one", [iphone()], [add, [iphone(priced(50_000, "2026-12-24"))]], [add, [iphone(priced(42_000, "2026-12-22"))]]],
    ["an older price comes before a newer one", [iphone()], [add, [iphone(priced(42_000, "2026-12-22"))]], [add, [iphone(priced(50_000, "2026-12-24"))]]],
    ["two items want the same picture", [], [add, [pixel({ pictures: [goodPicture(0)] })]], [add, [iphone()]]],
    ["the same new item twice", [], [add, [iphone()]], [add, [iphone()]]],
    ["the same name in two categories", [], [add, [iphone({ category: "tablet", ...bare })]], [add, [iphone(bare)]]],
    ["two similar names", [], [add, [goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", ...bare })]], [add, [goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", ...bare })]]],
    ["the same version with other prices", [iphone({ versions: [] })], [add, [iphone()]], [add, [iphone(priced(44_000, "2026-12-20"))]]],
    ["an outside twin gets its own entry, then it is added", [iphone()], [add, [goodItem({ maker: "Samsung", model: "Galaxy S24", ...bare })]], [add, [iphone({ twins: [outside] })]]],
    ["an outside twin gets its own entry, then it is checked", [iphone({ twins: [outside] })], [add, [goodItem({ maker: "Samsung", model: "Galaxy S24", ...bare })]], [check, [iphone({ twins: [outside] })]]],
    ["other words are saved first", [iphone()], [add, [words("black")]], [add, [words("blue")]]],
    ["a pair is saved, then checked", [], [add, [iphone({ twins: [toPixel] }), pixel({ twins: [{ maker: "Apple", model: "iPhone 15 Pro" }] })]], [check, [iphone({ twins: [toPixel] }), pixel({ twins: [{ maker: "Apple", model: "iPhone 15 Pro" }] })]]],
    ["a pair is checked, then one of them is added again", [iphone({ twins: [toPixel] }), pixel()], [check, [iphone({ twins: [toPixel] })]], [add, [iphone({ twins: [toPixel] })]]],
  ];

  /** In memory the second run waits for the one connection. On GitHub it has its own, and only the lock makes it wait. */
  it.each(races)("two runs at the same moment give the same as one after the other: %s", async (_, first, [workA, a], [workB, b]) => {
    const begin = async () => {
      await db.query("truncate looks, look_twins cascade");
      if (first.length > 0) expect((await addItems(db, first, TODAY)).refused).toEqual([]);
    };
    await begin();
    const [reportA, reportB] = [await workA(db.whole, a, TODAY), await workB(db.whole, b, TODAY)];
    const after = await saved();
    expect(reportA.refused).toEqual([]);

    for (const at of [2, 3, 4]) { // the first run has the lock from its second question on
      await begin();
      let asked = 0;
      let second: Promise<unknown> | undefined;
      const slow = through(async (text, query, params) => {
        if (++asked === at) {
          second = workB(db.whole, b, TODAY);
          await new Promise((resolve) => { setTimeout(resolve, 40); });
        }
        return query(text, params);
      });
      expect(await workA(slow.whole, a, TODAY)).toEqual(reportA);
      expect(await second).toEqual(reportB);
      expect(await saved()).toEqual(after);
    }
  });
});

/**
 * Files made at random, from a table of all faults this tool knows. Each fault says what it touches, so two faults in one
 * entry never hide each other by their nature, and what the report should then say is known exactly.
 */
describe("random files", () => {
  type Obj = Record<string, unknown>;
  type Item = Obj & { category: string; maker: string; model: string; twins: Obj[]; versions: { details: Record<string, string>; prices: Obj[] }[]; pictures: Obj[]; words?: string };
  type Made = {
    label: string; pristine: Item; item: Item;
    lines: { part: () => string; reason: RegExp }[];
    named: boolean; renamed?: boolean; badDetails: Set<number>; badShas: Set<number>; faults: string[];
  };
  type Mode = "add" | "check";
  /** `at` is the version or picture that the fault goes into. `touches` are paths: "v0.p0" touches everything inside it. */
  type Fault = {
    name: string; only?: Mode; touches: (at: number) => string[];
    fits?: (item: Item, at: number, saved: boolean) => boolean;
    put: (item: Item, at: number, made: Made) => void;
  };

  /** Mulberry32, so every run makes the same files. */
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const link = (path: string) => `https://example.com/${path}`;
  const retail = (overrides: Obj = {}) => goodPrice({ condition: "new", basis: "retail", evidenceCount: 1, ...overrides });
  const guides = (overrides: Obj = {}) => goodPrice({ basis: "guides", lowCents: 50_000, evidenceCount: 2, moreSourceUrls: ["https://other.example.org/guide"], sourceCredit: "Demo Guide", ...overrides });
  const make = (n: number, model: string, overrides: Obj = {}): Item => ({
    category: "phone", maker: "Acme", model, twins: [], words: `Acme ${model}, blue thing`, nameFingerprint: unitVector(100 + n),
    versions: [{ details: { storage: "128 GB" }, prices: [goodPrice(), retail()] }, { details: { storage: "256 GB" }, prices: [guides()] }],
    pictures: [2 * n, 2 * n + 1].map((k) => goodPicture(k, { sha256: String(10_000_000 + k).repeat(8) })), ...overrides,
  });
  const twin = (model: string, sourceUrl?: string) => ({ maker: "Acme", model, ...(sourceUrl ? { sourceUrl } : {}) });
  const outside = (name: string) => ({ maker: "Zeta", model: name, sourceUrl: link(name) });

  const savedItems = [
    make(1, "One", { twins: [outside("Zed"), twin("Two")] }), make(2, "Two", { twins: [twin("One")] }),
    make(3, "Three", { versions: [{ details: {}, prices: [goodPrice()] }] }),
    make(4, "Four", { category: "laptop", versions: [{ details: { chip: "M4", memory: "16 GB", storage: "1 TB" }, prices: [goodPrice(), retail()] }] }),
  ];
  const keeper = make(9, "Keeper");
  const mouse = make(10, "Mouse O", { category: "other", versions: [] });
  const newItems = [
    make(11, "Eleven", { twins: [twin("Twelve"), outside("Eleven")] }), make(12, "Twelve", { twins: [twin("Eleven")] }),
    make(13, "Thirteen", { twins: [twin("Three")], category: "car", versions: [{ details: { year: "2020", trim: "Sport" }, prices: [goodPrice({ lowCents: 2_000_000, highCents: 2_100_000 })] }] }),
    make(14, "Mouse O-", { category: "other", different: ["Acme Mouse O"], versions: [{ details: {}, prices: [guides(), retail()] }] }),
  ];
  const labelOf = ({ maker, model }: { maker: string; model: string }) => `${maker} ${model}`;
  /** These are checked before the files for `check` begin, the others are not. */
  const checkedItems = [savedItems[2]!];
  const savedNames = new Set([...savedItems, keeper, mouse].map(labelOf));

  const price = (item: Item, at: number) => item.versions[at]!.prices[0]!;
  const field = (name: string, value: unknown, reason: RegExp): Fault => ({
    name: `price ${name} ${JSON.stringify(value)}`, touches: (at) => [`v${at}.p0.${name}`],
    fits: (item, at) => !!item.versions[at]?.prices.length,
    put: (item, at, made) => { price(item, at)[name] = value; made.lines.push({ part: priceOf(made, at), reason }); },
  });
  const rule = (name: string, inside: string[], reason: RegExp, change: (price: Obj, item: Item) => void, basis: RegExp = /./, touches: string[] = []): Fault => ({
    name: `price rule ${name}`, touches: (at) => [...inside.map((part) => `v${at}.p0.${part}`), ...touches],
    fits: (item, at) => basis.test(String(item.versions[at]?.prices[0]?.basis ?? "")),
    put: (item, at, made) => { change(price(item, at), item); made.lines.push({ part: priceOf(made, at), reason }); },
  });
  const pictureField = (name: string, value: unknown, reason: RegExp): Fault => ({
    name: `picture ${name}`, touches: (at) => [`pics.${at}.${name}`], fits: (item, at) => at < item.pictures.length,
    put: (item, at, made) => { item.pictures[at]![name] = value; if (name === "sha256") made.badShas.add(at); made.lines.push({ part: pictureOf(made, at), reason }); },
  });
  const itemField = (name: string, value: unknown, touches: string[], reason: RegExp): Fault => ({
    name: `item ${name} ${String(value)}`, touches: () => touches,
    put: (item, _, made) => { if (value === undefined) delete item[name]; else (item as Obj)[name] = value; made.lines.push({ part: () => "", reason }); },
  });
  const extraTwin = (name: string, entry: unknown, part: (place: number) => string, reason?: RegExp): Fault => ({
    name: `twin ${name}`, touches: () => [`twins.${name}`],
    put: (item, _, made) => { const place = item.twins.push(entry as Obj); if (reason) made.lines.push({ part: () => `, ${part(place)}`, reason }); },
  });
  const wordsFault = (name: string, touches: string[], change: Obj, reason: RegExp, part = "name fingerprint"): Fault => ({
    name: `words ${name}`, touches: () => [...touches, "name"],
    put: (item, _, made) => { for (const [key, value] of Object.entries(change)) if (value === undefined) delete item[key]; else item[key] = value; made.lines.push({ part: () => `, ${part}`, reason }); },
  });
  const versionOf = (made: Made, at: number) => () =>
    `, ${made.badDetails.has(at) || made.item.category === "house" ? `version ${at + 1} of the file` : Object.values(made.pristine.versions[at]!.details).join(" ") || "unknown version"}`;
  const priceOf = (made: Made, at: number) => () => `${versionOf(made, at)()}, price`;
  const pictureOf = (made: Made, at: number) => () => `, ${made.badShas.has(at) ? `picture ${at + 1} of the file` : `picture ${String(made.pristine.pictures[at]!.sha256).slice(0, 8)}`}`;
  const TWICE = /Appears twice in this item/;
  /** A field of the version in which any short text may stand. */
  const freeText = ({ category }: Item) => ({ laptop: "chip", car: "trim", other: "edition" } as Record<string, string>)[category];
  const copy = <T>(value: T): T => structuredClone(value);
  const HTTPS = "must be an https link to a website";
  const EXTRA = /Unrecognized key/;

  const faults: Fault[] = [
    itemField("extra", 1, ["extra"], EXTRA),
    itemField("category", "house", ["category"], /category Invalid option: expected one of [^,]*other"/),
    itemField("twins", undefined, ["twins"], /twins Invalid input: expected array, received undefined/),
    itemField("versions", "none", ["v0", "v1", "v2"], /versions Invalid input: expected array, received string/),
    itemField("pictures", "none", ["pics"], /pictures Invalid input: expected array, received string/),
    itemField("wrongPictures", "none", ["wrong"], /wrongPictures Invalid input: expected array, received string/),
    itemField("different", "none", ["different"], /different Invalid input: expected array, received string/),
    { name: "maker", touches: () => ["name"], put: (item, _, made) => { item.maker = "bad@example.invalid"; made.named = false; made.lines.push({ part: () => "", reason: /maker has an email or web address, maker must be a short catalogue name/ }); } },
    { name: "maker and model", touches: () => ["name"], put: (item, _, made) => { item.maker = `${item.maker} 555`; item.model = "0199"; made.named = false; made.lines.push({ part: () => "", reason: /model looks like a phone, card or social security number/ }); } },
    ...["\u0000", "\ud800"].map((bad): Fault => ({
      name: `unreadable model ${JSON.stringify(bad)}`, touches: () => ["name"], put: (item, _, made) => { item.model += bad; made.named = false; made.lines.push({ part: () => "", reason: /model has invisible characters/ }); },
    })),
    { name: "number across model and version", touches: (at) => ["name", "category", "words", `v${at}.details`], fits: (item, at) => !!freeText(item) && at < item.versions.length, put: (item, at, made) => {
      item.model += " 1234";
      if (item.words) item.words = labelOf(item);
      item.versions[at]!.details[freeText(item)!] = "5678";
      made.named = false;
      made.renamed = true; // The new name alone is a right one, so the report gives it.
      made.badDetails.add(at);
      made.lines.push({ part: versionOf(made, at), reason: /maker, model and version together looks like a phone, card or social security number/ });
    } },
    { name: "different", touches: () => ["different"], fits: (item) => !item.different, put: (item, _, made) => { item.different = [""]; made.lines.push({ part: () => ", different", reason: /Too small: expected string to have >=1 characters/ }); } },

    { name: "no version", touches: () => ["v2.none"], put: (item, _, made) => { const place = (item.versions as unknown[]).push(5); made.lines.push({ part: () => `, version ${place} of the file`, reason: /Invalid input: expected object, received number/ }); } },
    { name: "version field", touches: (at) => [`v${at}.extra`], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { (item.versions[at] as Obj).extra = 1; made.lines.push({ part: () => `, version ${at + 1} of the file`, reason: EXTRA }); } },
    { name: "details", touches: (at) => [`v${at}.details`, "category"], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { item.versions[at]!.details = { nonsense: "x" }; made.badDetails.add(at); made.lines.push({ part: versionOf(made, at), reason: /Unrecognized key/ }); } },
    { name: "details value", touches: (at) => [`v${at}.details`, "category"], fits: (item, at) => !!item.versions[at]?.details.storage, put: (item, at, made) => { item.versions[at]!.details.storage = "big"; made.badDetails.add(at); made.lines.push({ part: versionOf(made, at), reason: /storage must be a capacity with units/ }); } },
    { name: "no details", touches: (at) => [`v${at}.details`], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { delete (item.versions[at] as Obj).details; made.badDetails.add(at); made.lines.push({ part: versionOf(made, at), reason: /details must be an object/ }); } },
    { name: "no prices", touches: (at) => [`v${at}.p0`, `v${at}.p1`], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { (item.versions[at] as Obj).prices = 5; made.lines.push({ part: () => `, version ${at + 1} of the file`, reason: /prices Invalid input: expected array, received number/ }); } },
    { name: "version twice", touches: (at) => [`v${at}.details`, "category"], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { item.versions.push({ details: copy(made.pristine.versions[at]!.details), prices: [] }); made.lines.push({ part: versionOf(made, at), reason: TWICE }); } },
    { name: "price twice", touches: (at) => [`v${at}.p0.condition`, `v${at}.p1`], fits: (item, at) => !!item.versions[at]?.prices.length, put: (item, at, made) => {
      item.versions[at]!.prices.push(copy(price(made.pristine, at)));
      made.lines.push({ part: () => `${versionOf(made, at)()}, ${String(price(made.pristine, at).condition)} price`, reason: TWICE });
    } },
    { name: "no price", touches: (at) => [`v${at}.p1.none`], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { (item.versions[at]!.prices as unknown[]).push(null); made.lines.push({ part: priceOf(made, at), reason: /Invalid input: expected object, received null/ }); } },

    field("condition", "old", /condition Invalid option: expected one of "new"\|"used"/), field("currency", "EUR", /currency Invalid input: expected "USD"/),
    field("lowCents", 0, /lowCents Too small: expected number to be >0/), field("lowCents", "x", /lowCents Invalid input: expected number, received string/),
    field("highCents", undefined, /highCents Invalid input: expected number, received undefined/), field("basis", 5, /basis Invalid option: expected one of "retail"\|"listings"\|"guides"/),
    field("evidenceCount", 0, /evidenceCount Too small: expected number to be >0/), field("sourceUrl", "http://example.com/a", new RegExp(`sourceUrl ${HTTPS}`)),
    field("sourceName", "", /sourceName Too small: expected string to have >=1 characters/), field("sourceCredit", "me@example.invalid", /sourceCredit has something private in it/),
    field("moreSourceUrls", 5, /moreSourceUrls Invalid input: expected array, received number/), field("provider", "x", /provider Invalid option: expected one of "web"\|"auto.dev"/),
    field("pricedOn", "soon", /pricedOn Invalid ISO date/), field("pricedOn", "1999-01-01", /pricedOn must be on or after 2000-01-01/), field("extra", 1, EXTRA),
    rule("wrong link", ["moreSourceUrls.wrong"], new RegExp(`moreSourceUrls\\.\\d+ ${HTTPS}`), (p) => { (p.moreSourceUrls as string[]).push("http://example.com/bad"); }),
    rule("Auto.dev", ["provider", "moreSourceUrls.auto"], /provider Auto\.dev sources must use the auto\.dev provider/, (p) => { (p.moreSourceUrls as string[]).push("https://auto.dev/p"); }),
    rule("future", ["pricedOn"], /pricedOn is in the future/, (p) => { p.pricedOn = "2027-01-01"; }),
    rule("high below low", ["lowCents", "highCents"], /highCents is below the low price/, (p) => { p.highCents = Number(p.lowCents) - 1; }),
    rule("too cheap", ["lowCents", "highCents"], /lowCents is not sensible for a \w+: expected \$\d+ to \$\d+/, (p) => { p.lowCents = 99; }, /retail|listings/, ["category"]),
    rule("too dear", ["lowCents", "highCents"], /lowCents is not sensible for a \w+: expected \$\d+ to \$\d+/, (p) => { p.highCents = 2_000_000_000; }, /retail|listings/, ["category"]),
    rule("basis", ["basis", "condition", "evidenceCount"], /basis new prices come from shops, used prices from listings or guides/, (p) => { p.basis = "retail"; }, /listings/),
    rule("four sellers", ["basis", "evidenceCount"], /evidenceCount needs five sellers/, (p) => { p.evidenceCount = 4; }, /listings/),
    rule("one guide", ["basis", "evidenceCount"], /evidenceCount needs two independent price guides, with a link to each/, (p) => { p.evidenceCount = 1; }, /guides/),
    rule("one site", ["basis", "evidenceCount", "sourceUrl", "moreSourceUrls"], /evidenceCount needs two independent price guides, with a link to each/, (p) => { p.moreSourceUrls = [link("again")]; }, /guides/),
    rule("guides apart", ["basis", "lowCents", "highCents"], /highCents is more than 20% above the other guide/, (p) => { p.highCents = Number(p.lowCents) * 2; }, /guides/),

    pictureField("url", "http://example.com/a.jpg", new RegExp(`url ${HTTPS}`)), pictureField("credit", "", /credit Too small: expected string to have >=1 characters/),
    pictureField("sha256", "ABC", /sha256 must be a 64-character lowercase hex sha256/), pictureField("width", 0, /width Too small: expected number to be >0/),
    pictureField("height", 100_001, /height must be at most 100,000/), pictureField("fingerprint", [1, 2], /fingerprint must be a list of 512 numbers/),
    pictureField("fingerprint", Array(512).fill(0), /fingerprint This is not a fingerprint/), pictureField("extra", 1, EXTRA),
    { name: "no picture", touches: () => ["pics.none"], put: (item, _, made) => { const place = (item.pictures as unknown[]).push(null); made.lines.push({ part: () => `, picture ${place} of the file`, reason: /Invalid input: expected object, received null/ }); } },
    { name: "picture twice", touches: (at) => [`pics.${at}.sha256`], fits: (item, at) => at < item.pictures.length, put: (item, at, made) => { item.pictures.push(copy(made.pristine.pictures[at]!)); made.lines.push({ part: pictureOf(made, at), reason: TWICE }); } },

    { ...extraTwin("no link", { maker: "Nokia", model: "3310" }, () => ""), only: "add" }, // `expected` below knows this rule
    { ...extraTwin("wrong link", { maker: "Nokia", model: "G42", sourceUrl: "http://example.com/g42" }, () => "twin Nokia G42", new RegExp(`sourceUrl ${HTTPS}`)), only: "add" },
    { ...extraTwin("field", { maker: "Nokia", model: "G60", sourceUrl: link("g60"), extra: 1 }, () => "twin Nokia G60", EXTRA), only: "add" },
    extraTwin("name", { maker: "bad@example.invalid", model: "X" }, (place) => `twin ${place} of the file`, /maker has an email or web address, maker must be a short catalogue name/),
    extraTwin("no object", 5, (place) => `twin ${place} of the file`, /Invalid input: expected object, received number/),
    { name: "own twin", touches: () => ["twins.own", "name"], put: (item, _, made) => { item.twins.push({ maker: "ACME", model: item.model }); made.lines.push({ part: () => `, twin ACME ${item.model}`, reason: /An item cannot be its own twin/ }); } },
    { name: "twin twice", touches: () => ["twins.0"], fits: (item) => item.twins.length > 0, put: (item, _, made) => { item.twins.push(copy(item.twins[0]!)); made.lines.push({ part: () => `, twin ${labelOf(item.twins[0] as Item)}`, reason: TWICE }); } },

    wordsFault("missing", ["words"], { words: undefined }, /words and nameFingerprint go together/),
    wordsFault("numbers missing", ["words"], { nameFingerprint: undefined }, /words and nameFingerprint go together/),
    wordsFault("private", ["words.text"], { words: "write to me@example.invalid" }, /words has an email or web address, must be a short catalogue name/),
    wordsFault("of something else", ["words.text"], { words: "Zeta Zed, a thing" }, /words must be "Acme [^"]*", or begin with it and a comma/),
    wordsFault("numbers", ["words.numbers"], { nameFingerprint: [1] }, /nameFingerprint must be a list of 512 numbers/),

    { name: "wrongPictures in add", only: "add", touches: () => ["wrong"], put: (item, _, made) => { item.wrongPictures = ["e".repeat(64)]; made.lines.push({ part: () => ", wrongPictures", reason: /Only used with check/ }); } },
    { name: "wrongPictures entry", only: "check", touches: () => ["wrong"], put: (item, _, made) => { item.wrongPictures = ["x"]; made.lines.push({ part: () => ", wrongPictures", reason: /must be a 64-character lowercase hex sha256/ }); } },
    { name: "wrongPictures twice", only: "check", touches: () => ["wrong", "name"], put: (item, _, made) => {
      item.wrongPictures = ["e".repeat(64), "e".repeat(64)];
      made.lines.push({ part: () => ", picture eeeeeeee", reason: /Appears twice in wrongPictures/ }, { part: () => ", picture eeeeeeee", reason: /Is not saved for this item/ });
    } },
    { name: "wrongPictures in both", only: "check", touches: (at) => ["wrong", `pics.${at}.sha256`], fits: (item, at) => at < item.pictures.length, put: (item, at, made) => { item.wrongPictures = [item.pictures[at]!.sha256]; made.lines.push({ part: pictureOf(made, at), reason: /Listed in both pictures and wrongPictures/ }); } },

    // What only the database shows.
    { name: "older price", only: "add", touches: (at) => [`v${at}.p0`, `v${at}.details`, "category", "name"], fits: (item, at, saved) => saved && !!item.versions[at]?.prices.length, put: (item, at, made) => {
      Object.assign(price(item, at), { lowCents: 46_000, pricedOn: "2026-12-01" });
      made.lines.push({ part: () => `${versionOf(made, at)()}, ${String(price(item, at).condition)} price`, reason: /An existing price has the same or a newer date with different facts/ });
    } },
    { name: "picture of another item", only: "add", touches: () => ["pics.other", "name"], put: (item, _, made) => { item.pictures.push(copy(keeper.pictures[0]!)); made.lines.push({ part: () => `, picture ${String(keeper.pictures[0]!.sha256).slice(0, 8)}`, reason: /This picture is already used by another item/ }); } },
    ...([["width", 801], ["fingerprint", unitVector(400)]] as const).map(([name, value]): Fault => ({
      name: `another ${name}`, only: "add", touches: (at) => [`pics.${at}`, "name"], fits: (item, at, saved) => saved && at < item.pictures.length,
      put: (item, at, made) => { item.pictures[at]![name] = value; made.lines.push({ part: pictureOf(made, at), reason: /Different size or fingerprint for the same picture\. Name it in wrongPictures with check first, then add it again/ }); },
    })),
    { name: "another category", touches: () => ["category", "name", "v0", "v1"], fits: (item, _, saved) => saved && item.category === "phone", put: (item, _, made) => { item.category = "tablet"; made.lines.push({ part: () => "", reason: /Saved under category phone, not tablet/ }); } },
    { name: "similar item", only: "add", touches: () => ["different", "name"], fits: (item) => !!item.different, put: (item, _, made) => { delete item.different; made.lines.push({ part: () => "", reason: /Similar items already exist: Acme Mouse O/ }); } },
    { ...wordsFault("other words", ["words"], { words: "" }, /Other words are saved for this item, and what is saved never changes/), only: "add", fits: (_, __, saved) => saved,
      put: (item, _, made) => { item.words = `${labelOf(item)}, red thing`; made.lines.push({ part: () => ", name fingerprint", reason: /Other words are saved for this item, and what is saved never changes/ }); } },
    { ...wordsFault("other numbers", ["words"], { nameFingerprint: unitVector(401) }, /Other numbers are saved for these words, and what is saved never changes/), only: "add", fits: (_, __, saved) => saved },
    { name: "another twin link", only: "add", touches: () => ["twins.0", "name"], fits: (item, _, saved) => saved && !!item.twins[0]?.sourceUrl, put: (item, _, made) => { item.twins[0]!.sourceUrl = link("else"); made.lines.push({ part: () => `, twin ${labelOf(item.twins[0] as Item)}`, reason: /Saved outside twin has a different source link/ }); } },

    { name: "other price", only: "check", touches: (at) => [`v${at}.p0`, `v${at}.details`, "category", "name"], fits: (item, at) => !!item.versions[at]?.prices.length, put: (item, at, made) => {
      price(item, at).sourceName = "Someone Else";
      made.lines.push({ part: () => `${versionOf(made, at)()}, ${String(price(item, at).condition)} price`, reason: /Saved price has different facts/ });
    } },
    { name: "version not saved", only: "check", touches: () => ["v2.more", "category", "name"], put: (item, _, made) => { const [first] = made.pristine.versions; item.versions.push({ details: { storage: "8 TB" }, prices: [copy(first!.prices[0]!)] }); made.lines.push({ part: () => ", 8 TB", reason: /Not found in the database/ }); }, fits: (item) => item.category !== "other" },
    ...([["url", link("else.jpg")], ["credit", "Someone Else"], ["width", 801], ["height", 601], ["fingerprint", unitVector(400)]] as const).map(([name, value]): Fault => ({
      name: `saved picture ${name}`, only: "check", touches: (at) => [`pics.${at}`, "name"], fits: (item, at) => at < item.pictures.length,
      put: (item, at, made) => { item.pictures[at]![name] = value; made.lines.push({ part: pictureOf(made, at), reason: new RegExp(`Another ${name} is saved`) }); },
    })),
    { name: "picture not saved", only: "check", touches: () => ["pics.other", "name"], put: (item, _, made) => { item.pictures.push(goodPicture(300)); made.lines.push({ part: () => ", picture 00000000", reason: /Not found in the database/ }); } },
    { name: "twin not saved", only: "check", touches: () => ["twins", "name"], put: (item, _, made) => { item.twins.push(outside("Zoo")); made.lines.push({ part: () => ", twins check", reason: /Twins in file do not match the twins saved in the database/ }); } },
    { name: "twin left out", only: "check", touches: () => ["twins", "name"], fits: (item) => item.twins.length > 0, put: (item, _, made) => { item.twins.shift(); made.lines.push({ part: () => ", twins check", reason: /Twins in file do not match the twins saved in the database/ }); } },
    { name: "twin link left out", only: "check", touches: () => ["twins", "name"], fits: (item) => !!item.twins[0]?.sourceUrl, put: (item, _, made) => { delete item.twins[0]!.sourceUrl; made.lines.push({ part: () => ", twins check", reason: /The link of Zeta Zed is missing/ }); } },
    { ...wordsFault("others in check", ["words"], {}, /./), only: "check", put: (item, _, made) => { item.words = `${labelOf(item)}, red thing`; made.lines.push({ part: () => ", words", reason: /The words in the file are not the saved ones/ }); } },
  ];

  const collide = (a: string[], b: string[]) => a.some((x) => b.some((y) => x === y || x.startsWith(`${y}.`) || y.startsWith(`${x}.`)));
  const start = (pristine: Item): Made => ({ label: labelOf(pristine), pristine, item: copy(pristine), lines: [], named: true, badDetails: new Set(), badShas: new Set(), faults: [] });

  // What is no fault. Each one changes something that the tables or the report must show.
  type Change = { name: string; only: Mode; fits?: (item: Item, saved: boolean) => boolean; put: (item: Item) => void };
  const changes: Change[] = [
    { name: "newer price", only: "add", fits: (item) => item.versions.length > 0, put: (item) => { Object.assign(price(item, 0), { lowCents: 47_000, highCents: 55_000, pricedOn: "2026-12-24" }); }},
    { name: "one more version", only: "add", fits: (item) => item.category === "phone", put: (item) => { item.versions.push({ details: { storage: "2 TB" }, prices: [retail()] }); } },
    { name: "one more price", only: "add", fits: (item) => item.versions[1]?.prices.length === 1 && item.versions[1].prices[0]!.condition === "used", put: (item) => { item.versions[1]!.prices.push(retail({ sourceName: "Shop" })); } },
    { name: "one more picture", only: "add", put: (item) => { item.pictures.push(goodPicture(5, { sha256: String(20_000_000 + Number(String(item.pictures[0]!.sha256).slice(0, 8))).repeat(8) })); } },
    { name: "a picture moved", only: "add", put: (item) => { item.pictures[0]!.url = link("moved.jpg"); } },
    { name: "a new credit", only: "add", put: (item) => { item.pictures[1]!.credit = "Someone Else"; } },
    { name: "no credit", only: "add", put: (item) => { delete item.pictures[1]!.credit; } },
    { name: "no pictures", only: "add", put: (item) => { delete (item as Obj).pictures; } },
    { name: "no words", only: "add", put: (item) => { delete item.words; delete item.nameFingerprint; } },
    { name: "nothing about twins", only: "add", put: (item) => { (item as Obj).twins = null; } },
    { name: "one more outside twin", only: "add", fits: (item) => !!item.twins, put: (item) => { item.twins.push(outside("More")); } },
    { name: "a saved item as twin", only: "add", fits: (item) => !!item.twins, put: (item) => { item.twins.push(twin("Keeper")); } },
    { name: "a version left out", only: "check", put: (item) => { item.versions.shift(); } },
    { name: "a price left out", only: "check", fits: (item) => !!item.versions.at(-1), put: (item) => { item.versions.at(-1)!.prices.shift(); } },
    { name: "a wrong picture", only: "check", put: (item) => { item.wrongPictures = [item.pictures.pop()!.sha256]; } },
    { name: "nothing about twins in check", only: "check", put: (item) => { (item as Obj).twins = null; } },
    { name: "a checked item without its pictures and words", only: "check", fits: (item) => checkedItems.some(({ model }) => model === item.model) && !item.wrongPictures, put: (item) => { delete (item as Obj).pictures; delete item.words; delete item.nameFingerprint; } },
  ];

  /** Adds what the report may say because of the whole file: what stands twice, and twins that are nowhere. */
  function judge(file: Made[], mode: Mode) {
    const names = new Set([...savedNames, ...file.filter(({ named }) => named).map(({ label }) => label)]);
    for (const made of file) {
      const same = file.flatMap(({ label, named }, i) => (named && label === made.label ? i + 1 : []));
      if (made.named && same.length > 1) made.lines.push({ part: () => "", reason: new RegExp(`This item stands twice in this file \\(entries ${same.join(" and ")}\\)`) });
      if (mode === "check" || !Array.isArray(made.item.twins)) continue;
      for (const other of made.item.twins) {
        if (!isTwin(other) || other.sourceUrl || names.has(labelOf(other)) || labelOf(other).toLowerCase() === made.label.toLowerCase()) continue;
        made.lines.push({ part: () => `, twin ${labelOf(other)}`, reason: /An outside twin needs a source link/ });
      }
    }
  }
  const isTwin = (value: unknown): value is Item => !!value && typeof value === "object" && !String((value as Obj).maker).includes("@");

  /** Every line has to be made of faults that were put in and nothing else, and every entry that is wrong has to have at least one. */
  function compare(refused: string[], file: Made[], tag: string) {
    const all = file.flatMap((made) => made.lines.map(({ part, reason }) => ({ made, reason, prefix: `${made.named ? made.label : made.renamed ? labelOf(made.item) : `Item ${file.indexOf(made) + 1}`}${part()}: ` })));
    const named = new Set<Made>();
    for (const line of refused.slice(1)) {
      let left = line;
      for (const { made, reason, prefix } of all) {
        if (!line.startsWith(prefix) || !reason.test(line.slice(prefix.length))) continue;
        left = prefix + left.slice(prefix.length).replace(reason, "");
        named.add(made);
      }
      expect(left, `${tag}\nnot put in: ${line}`).toMatch(/: [,. ]*$/);
    }
    expect(file.filter((made) => made.lines.length > 0 && !named.has(made)).map(({ label }) => label), `${tag}\nnot blamed, in:\n${refused.join("\n")}`).toEqual([]);
  }

  const tables = ["looks", "versions", "prices", "look_twins", "outside_twins", "reference_pictures", "fingerprints_models_1", "name_fingerprints_models_1"];
  /** Keeps what is saved now, and gives back the way to it. */
  async function keep(schema: string) {
    await db.query(`create schema ${schema}`);
    // Deleting a few rows is much faster than emptying eight tables.
    const steps: [string][] = [["delete from look_twins"], ["delete from looks"]];
    for (const table of tables) {
      await db.query(`create table ${schema}.${table} as table ${table}`);
      const [row] = await db.query<{ names: string }>("select string_agg(column_name, ', ') as names from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'", [table]);
      steps.push([`insert into ${table} (${row!.names}) overriding system value select ${row!.names} from ${schema}.${table}`]);
    }
    return () => db.whole(async (inside) => {
      for (const [text] of steps) await inside.query(text);
      return { keep: true, result: null };
    });
  }

  async function begin(mode: Mode, schema: string) {
    const all = [...savedItems, keeper, mouse];
    expect((await addItems(db, all, TODAY)).refused).toEqual([]);
    expect((await checkItems(db, mode === "add" ? all : checkedItems, TODAY)).refused).toEqual([]);
    // What the files start from is worked out here too, not taken from the tool.
    const first = expectedAdd({}, all);
    const before = expectedCheck(first.state, mode === "add" ? all : checkedItems).state;
    expect(await saved()).toEqual(before);
    return { before, reset: await keep(schema) };
  }

  async function runFiles(mode: Mode, seed: number, count: number, schema: string) {
    const random = seeded(seed);
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
    const work = mode === "add" ? addItems : checkItems;
    const { before, reset } = await begin(mode, schema);
    const used = new Map<string, number>();
    const countUp = (name: string) => used.set(name, (used.get(name) ?? 0) + 1);
    /** The one that was used least, so all of them get their turn. */
    const least = <T extends { name: string }>(from: T[]) => from.reduce((a, b) => ((used.get(b.name) ?? 0) < (used.get(a.name) ?? 0) ? b : a));
    let [accepted, refused] = [0, 0];

    for (let n = 0; n < count; n++) {
      // Twins that need each other stand in one file.
      const groups = mode === "add" ? [savedItems.slice(0, 2), [savedItems[2]!], [savedItems[3]!], newItems.slice(0, 2), [newItems[2]!], [newItems[3]!]] : [savedItems.slice(0, 2), [savedItems[2]!], [savedItems[3]!]];
      const file = groups.filter(() => random() < 0.45).flat().map((item) => start(copy(item)));
      if (file.length === 0) file.push(start(copy(pick(mode === "add" ? newItems.slice(2) : savedItems.slice(2)))));
      const target = pick(file);
      const wrong = random() < 0.6;
      for (const made of file) {
        const saved = savedNames.has(made.label);
        if (!wrong || (made !== target && random() < 0.6)) {
          for (let wanted = Math.floor(random() * 3); wanted > 0; wanted--) {
            const possible = changes.filter(({ name, only, fits }) => only === mode && !made.faults.includes(name) && Array.isArray(made.item.pictures) && (fits?.(made.item, saved) ?? true));
            if (possible.length === 0) break;
            const change = least(possible);
            change.put(made.item);
            made.faults.push(change.name);
            countUp(change.name);
          }
          continue;
        }
        const taken: string[] = [];
        // Half of the entries get all their faults in one place, such as one price, where faults hide each other most.
        const together = random() < 0.5;
        let kind = "";
        let at = Math.floor(random() * 2);
        for (let wanted = 1 + Math.floor(random() * 3), tries = 0; wanted > 0 && tries < 60; tries++) {
          if (!together) at = Math.floor(random() * 2);
          const possible = faults.filter(({ name, only, fits, touches }) => name.startsWith(kind) && (only ?? mode) === mode && (fits?.(made.pristine, at, saved) ?? true) && !collide(touches(at), taken));
          if (possible.length === 0) continue;
          const fault = made === target && !kind ? least(possible) : pick(possible);
          taken.push(...fault.touches(at));
          fault.put(made.item, at, made);
          made.faults.push(fault.name);
          if (together) kind = fault.name.split(" ")[0]!;
          countUp(fault.name);
          wanted -= 1;
        }
      }
      if (wrong && random() < 0.1 && target.named) file.push(start(copy(target.pristine))); // the same item twice
      file.sort(() => random() - 0.5);

      judge(file, mode);
      const tag = `${mode} file ${n}: ${file.map(({ label, faults }) => `${label} [${faults.join("; ")}]`).join(" | ")}`;
      await reset();
      const items = file.map(({ item }) => item);
      const { recognition: _, ...report } = await work(db, items, TODAY); // compares all tables when the file is refused
      void _;
      if (file.some(({ lines }) => lines.length > 0)) {
        refused += 1;
        expect(report.refused.length, tag).toBeGreaterThan(1);
        compare(report.refused, file, tag);
        continue;
      }
      accepted += 1;
      expect(report.refused, tag).toEqual([]);
      const { state, lines } = (mode === "add" ? expectedAdd : expectedCheck)(before, items);
      expect(sorted(report), tag).toEqual(sorted({ ...lines, refused: [] }));
      expect(await saved(), tag).toEqual(state);
      const all = await everything();
      const second = await work(db, items, TODAY);
      expect(await everything(), `${tag}, second run`).toEqual(all);
      if (items.some(({ wrongPictures }) => wrongPictures)) continue; // they are gone, and the report says so
      expect([...second.added, ...second.refreshed, ...second.checked, ...second.refused], `${tag}, second run`).toEqual([]);
      expect([...second.unchanged].sort(), tag).toEqual([...report.added, ...report.refreshed, ...report.checked, ...report.unchanged].sort());
    }
    return { accepted, refused, unused: [...faults, ...changes].filter(({ name, only }) => (!only || only === mode) && !used.has(name)).map(({ name }) => name) };
  }

  it.each([["add", 14, 300], ["check", 15, 200]] as const)("%s saves exactly what a right file says, and nothing at all of a wrong one", async (mode, seed, count) => {
    const { accepted, refused, unused } = await runFiles(mode, seed, count, `kept_${mode}`);
    expect(unused).toEqual([]);
    expect(accepted).toBeGreaterThan(60);
    expect(refused).toBeGreaterThan(100);
  }, 60_000);

  it.each(["add", "check"] as const)("%s saves nothing for each fault alone, next to an entry that is right", async (mode) => {
    const { reset } = await begin(mode, `alone_${mode}`);
    const right = mode === "add" ? newItems[3]! : savedItems[3]!;
    const candidates = [...savedItems.slice(0, 3), ...(mode === "add" ? [newItems[2]!, newItems[3]!] : [savedItems[3]!])];
    let tried = 0;
    for (const fault of faults.filter(({ only }) => (only ?? mode) === mode)) {
      const [item, at] = candidates.flatMap((one) => [0, 1].map((place) => [one, place] as const)).find(([one, place]) => fault.fits?.(one, place, savedNames.has(labelOf(one))) ?? true)!;
      const made = start(copy(item));
      fault.put(made.item, at, made);
      const file = item === right ? [start(copy(mode === "add" ? newItems[2]! : savedItems[2]!)), made] : [start(copy(right)), made];
      judge(file, mode);
      await reset();
      const report = await (mode === "add" ? addItems : checkItems)(db, file.map((one) => one.item), TODAY);
      expect(report.refused.length, fault.name).toBeGreaterThan(1);
      compare(report.refused, file, fault.name);
      tried += 1;
    }
    expect(tried).toBeGreaterThan(60);
  }, 60_000);
});

describe("what is saved counts too", () => {
  const exec = promisify(execFile);
  it("reads a new version together with the saved spelling of the name (S5.5)", async () => {
    const code = (model: string, versions: unknown[]) => [{ category: "other", maker: "Acme", model, twins: null, versions }];
    expect((await addItems(db, code("Code", []), TODAY)).refused).toEqual([]);
    for (const work of [addItems, checkItems]) {
      const { refused } = await work(db, code("Co de", [{ details: { edition: "5678" }, prices: [] }]), TODAY);
      expect(refused).toHaveLength(2);
      // Together they are private, so neither is repeated.
      expect(refused[1]).toMatch(/^Item 1, version 1 of the file: The saved name of this item and this version together /);
      expect(refused.join()).not.toMatch(/Co ?de|5678/);
    }
  });

  it("refuses another size for a saved picture that has no fingerprint yet, and adds the fingerprint when the size is right", async () => {
    await addItems(db, [goodItem()], TODAY);
    await db.query("delete from fingerprints_models_1");
    for (const wrong of [{ width: 801 }, { height: 601 }]) {
      const { refused } = await addItems(db, [goodItem({ pictures: [goodPicture(0, wrong)] })], TODAY);
      expect(refused[1]).toContain("Different size or fingerprint for the same picture.");
    }
    expect((await addItems(db, [goodItem()], TODAY)).refused).toEqual([]);
    expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 1 }]);
  });

  it("names every malformed entry when it makes name fingerprints", async () => {
    const wrong = [[], {}, null, 5, "car park"].map((category) => ({ maker: "Acme", model: "Wave", category }));
    const script = [
      "import importlib.util, json, sys",
      "sys.dont_write_bytecode = True",
      "spec = importlib.util.spec_from_file_location('fp', 'scripts/fingerprint-names.py')",
      "fp = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(fp)",
      "for item in json.loads(sys.argv[1]):",
      "    try: fp.words_of(item); print('accepted')",
      "    except fp.Refused as why: print(why)",
    ].join("\n");
    const { stdout } = await exec("/bin/sh", ["-c", `python3 -c "$1" "$2"`, "--", script, JSON.stringify(wrong)]);
    expect(stdout.trim().split("\n")).toEqual(Array(5).fill("needs words, or a maker, a model and a known category"));
  });
});

describe("the file and the database are read exactly", () => {
  it("confirms nothing when an ID is too large to tell from the next one", async () => {
    await db.query("insert into looks (id, category, maker, model) overriding system value values (9007199254740992, 'other', 'Acme', 'Beta'), (9007199254740993, 'other', 'Acme', 'Gamma')");
    const { refused } = await checkItems(db, [{ category: "other", maker: "Acme", model: "Gamma", twins: null, versions: [] }], TODAY);
    expect(refused[1]).toContain("A number in the database is too large to read exactly");
  });

  it("refuses words that would be saved differently from what their numbers were made from", async () => {
    const item = (words: string) => ({ category: "phone", maker: "Acme", model: "Beta™", twins: null, versions: [], words, nameFingerprint: unitVector(3) });
    for (const words of ["Acme Beta™, phone", "Acme Beta, ｐhone", "Acme Beta, phone®"]) {
      const { refused } = await addItems(db, [item(words)], TODAY);
      expect(refused, words).toHaveLength(2);
      expect(refused[1]).toContain('words must be written as "Acme Beta, phone"');
    }
    expect((await addItems(db, [item("Acme Beta, phone")], TODAY)).refused).toEqual([]);
  });

  it("says what to do when an earlier run already removed the wrong picture, and changes nothing", async () => {
    await addItems(db, [goodItem()], TODAY);
    const file = [goodItem({ pictures: [], wrongPictures: [goodPicture(0).sha256] })];
    expect((await checkItems(db, file, TODAY)).removed).toHaveLength(1);
    const { refused } = await checkItems(db, file, TODAY);
    expect(refused).toHaveLength(2);
    expect(refused[1]).toContain("Is not saved for this item. If an earlier run removed it, take it out of wrongPictures.");
  });

  it("finds only the real fault of a price, whatever sites the file names", async () => {
    for (const site of ["one", "two", "one-0", "two-0", "three-0", "one-1", "www.one-0"]) {
      const price = goodPrice({ basis: "guides", evidenceCount: 2, lowCents: 50_000, sourceUrl: "http://example.com/", moreSourceUrls: [`https://${site}.invalid/`] });
      const { refused } = await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [price] }] })], TODAY);
      expect(refused, site).toHaveLength(2);
      expect(refused[1], site).toMatch(/sourceUrl must be an https link to a website\.$/);
    }
  });
});

describe("nothing private is saved or shown (S5.5)", () => {
  const address = "postgresql://demo:made-up@db.example.invalid/shop";
  const twice = (text: string) => encodeURIComponent(encodeURIComponent(text));

  it("keeps a refused name out of the report, and an unknown field that is no plain word", async () => {
    for (const work of [addItems, checkItems]) {
      const items = [goodItem({ maker: "bad@example.invalid" }), goodItem({ model: "Password demo-only" }), goodItem({ maker: address, model: 5 }),
        goodItem({ "bad@example.invalid": 1, [address]: 2 }), goodItem({ ["AKIA" + "X".repeat(16)]: 1 }), goodItem({ pictures: [goodPicture(0, { demo: 1 })] }), goodItem({ versions: [{ details: { demo: "x" }, prices: [goodPrice({ demo: 1 })], demo: 1 }] }), goodItem({ twins: [{ maker: "bad@example.invalid", model: "Password demo-only" }], different: [address, 5], wrongPictures: [address] })];
      const report = await work(db, items, TODAY);
      expect(report.refused.length).toBeGreaterThan(5);
      expect(formatReport(report)).not.toMatch(/example\.invalid|demo|made-up|postgres|akia/i);
    }
  });

  const secrets = ["APIKey made-up", "Access Token made-up", "api key made-up", "Secret-Key made-up", "Client Secret made-up", "Bearer Token made-up", "Passcode made-up", "Private Key made-up", "License Key made-up", "Wi-Fi key made-up", "WPA2-PSK made-up", "Authorization Bearer made-up", "Network Key made-up", "OTP: made-up", "OTP made-up", "WiFi pass: made-up", "Recovery Code made-up", "Seed Phrase made-up", "Session ID made-up", "Session Cookie made-up", "JWT made-up", "whsec_made-up", "Door Code made-up", "glpat-made-up", "WiFi PW Made-Up", "GitHub Token made-up", "PW Made-Up", "WiFi PSWD: Made-Up", "WiFi P/W: Made-Up", "Passwrd Made-Up", "Router PWRD: Made-Up", "Demo Psswrd: Made-Up", "Demo KY: Made-Up", "Demo SSID: Made-Up", "Demo Network is Made-Up", "Demo Serial: Made-Up", "Demo Account is Made-Up", "Demo Seed: Made-Up", "Demo Door: Made-Up"];
  const namePlaces: ((secret: string) => Record<string, unknown>)[] = [
    (model) => ({ maker: "Demo", model }), (maker) => ({ maker }), (model) => ({ twins: [{ maker: "Demo", model }] }), (model) => ({ different: [{ maker: "Demo", model }] }),
    (credit) => ({ pictures: [goodPicture(0, { credit })] }), (edition) => ({ category: "headphones", versions: [{ details: { edition }, prices: [] }] }),
    (sourceName) => ({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceName })] }] }), (sourceCredit) => ({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceCredit })] }] }),
  ];
  // One test for each place, so that none is long on a slow computer.
  it.each(namePlaces.map((put, i) => [i, put] as const))("refuses a password or a key in every name, however its words are joined, and does not repeat it (place %i)", async (i, put) => {
    for (const secret of secrets) {
      const report = await addItems(db, [goodItem(put(secret))], TODAY);
      expect(report.refused.length, `${i}: ${secret}`).toBeGreaterThan(0);
      expect(formatReport(report), `${i}: ${secret}`).not.toMatch(/made-up/);
    }
  });

  it("refuses a label in a credit that no credit needs", async () => {
    // A credit may have a ":" only after a word for what a credit is.
    for (const line of ["Wi-Fi key: made-up", "Authorization: Bearer made-up", "PIN: made-up", "Login: made-up", "Photo: Demo, door: made-up", "door=made-up", "door： made-up", "door＝ made-up"]) {
      const report = await addItems(db, [goodItem({ pictures: [goodPicture(0, { credit: line })] })], TODAY);
      expect(report.refused.length, line).toBeGreaterThan(0);
      expect(formatReport(report), line).not.toMatch(/made-up/);
    }
    for (const line of ["Photo: Demo Studio", "Image credit: Demo, CC BY-SA 4.0, Wikimedia Commons", "Photo by: Demo", "Source: Demo Shop", "© Demo Inc."]) {
      expect((await addItems(db, [goodItem({ versions: [], pictures: [goodPicture(0, { credit: line })] })], TODAY)).refused.filter((text) => text.includes("credit")), line).toEqual([]);
    }
    await db.query("truncate looks, look_twins cascade");
  });

  it("refuses a key whose halves stand in the maker and the model, whatever was between them", () => {
    for (const [maker, model] of [["sk", "ant-made-up"], ["glpat", "made-up"], ["npg", "madeup123456"], ["AKIA", "X".repeat(16)]] as const) expect(problemWith(maker, model), maker).toBeTruthy();
  });

  it("refuses a PIN as people write one, and a long code outside the address of a picture", () => {
    for (const line of ["PIN for ATM 1984", "1999 is the PIN", "PIN for ATM 47 11", "ATM P.I.N. 4711", "PIN for ATM 47", "Passcode 4-7-1-1"]) {
      expect(problemWith("Demo", line), line).toBeTruthy();
      expect(credit(200).safeParse(`Photo: ${line}`).success, line).toBe(false);
    }
    const code = "123e4567-e89b-12d3-a456-426614174000";
    for (const word of ["magic_link", "team-invite", "autologin", "access", "private", "tokenized", "e/invite", "demo"]) {
      for (const link of [`${word}/${code}`, `${word}?id=${code}`, `p/${word}-${code}`]) expect(sourceLink.safeParse(`https://example.com/${link}`).success, link).toBe(false);
      if (word !== "demo") expect(sourceLink.safeParse(`https://example.com/${code}/${word}`).success, word).toBe(false);
    }
    for (const link of ["pin-1984", "pin/1984", "atm-pin-1984/demo.jpg"]) expect(sourceLink.safeParse(`https://example.com/${link}`).success, link).toBe(false);
    expect(sourceLink.safeParse("https://example.com/keyboards/demo-keys-s/launch-2025/demo-keys-s-top.png").success).toBe(true);
    for (const link of [`files/demo_black_${code}.jpg`, `images/${code}/DEMO+SHOE.png`, `transform/${code}/Demo_Black_x2_2`, "images/0123456789abcdef0123.webp"]) expect(sourceLink.safeParse(`https://cdn.example.com/${link}`).success, link).toBe(true);
  });

  it("still takes a long user name in a credit and the size of a picture in a link", () => {
    expect(credit(200).safeParse("JustAnotherPhotographer, CC0, Wikimedia Commons").success).toBe(true);
    const link = "https://assets.example.com/transform/315d0d30-1503-4a3a-9105-a228150d9bbb/Demo_Black_x2_2?quality=90&io=";
    for (const size of ["width:1200,height:900,transform:fit", "width:1200"]) expect(sourceLink.safeParse(link + size).success, size).toBe(true);
    for (const other of ["width:made-up", "transform:fit,key:made-up", "demo:madeup", "width:1200,555:0142", "transform:Made1Up2"]) expect(sourceLink.safeParse(link + other).success, other).toBe(false);
  });

  it("refuses license keys, random tokens, more service prefixes, and new label or link shapes", async () => {
    for (const model of ["AB12-CD34-EF56", "AB12-CD34-EF56-GH78", "Tag aB3dE5gH7jK9mN1p", "Tag a1b2c3d4e5f6g7h8i9", `ASIA${"X".repeat(16)}`, "GOCSPX-xxxxxxxxxxxx", "sk-or-v1-xxxxxxxxxx", "gloas-xxxxxxxxxx", "xapp-xxxxxxxxxx", "pypi-xxxxxxxxxxxx", "npg_xxxxxxxxxxxx", "sbp_xxxxxxxxxxxx", "vcp_xxxxxxxxxxxx", "redis://demo:madeup@h/0", "Door:Made-Up", "Door1: Made-Up", "Pass / Made-Up", "Door - Made-Up", "WiFi - Made-Up", "SSID - Made-Up", "Door – Made-Up", "githubtoken made-up", "deploykey made-up", "smtppass made-up"]) {
      expect(problemWith("Demo", model), model).toBeTruthy();
    }
    for (const line of ["Photo: Demo, AB12-CD34-EF56-GH78", `Photo: ASIA${"X".repeat(16)}`, "Photo: npg_xxxxxxxxxxxx", "Photo: aB3dE5gH7jK9mN1pQ2r", "Photo: Demo Key -> Made-Up", `Photo: ${"madeup1234".repeat(2)}ab`]) {
      expect(credit(200).safeParse(line).success, line).toBe(false);
    }
    for (const link of ["https://example.com/services/T00000000/B00000000/abcd1234efgh5678", "https://example.com/hook/made-up", "https://example.com/oauth/made-up", "https://example.com/session/made-up", "https://example.com/recovery/made-up", "https://example.com/license/made-up", "https://example.com/item/AB12-CD34-EF56-GH78", "https://example.com/item/a1b2-c3d4-e5f6-g7h8-i9j0", "https://example.com/item/aB3dE5gH7jK9mN1p", "https://example.com/npg_xxxxxxxxxxxx", "https://example.com/?id=demo:made-up", "https://example.com/?id=key_made-up", "https://example.com/?id=pass-made-up", "https://example.com/?id=tok_made-up", "https://npg-madeup.example.com/", "https://secret-made-up.example.com/"]) {
      expect(sourceLink.safeParse(link).success, link).toBe(false);
    }
    // Split well-known key across maker/model and sourceName/sourceCredit.
    expect((await addItems(db, [goodItem({ maker: "AKIA", model: "X".repeat(16) })], TODAY)).refused.length).toBeGreaterThan(0);
    expect((await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceName: "AKIA", sourceCredit: "X".repeat(16) })] }] })], TODAY)).refused.length).toBeGreaterThan(0);
  });

  it("refuses label with number in either order, split keys across fields, and normalized private link labels (round 17b)", async () => {
    // A: label word and number with words between, in either order.
    for (const line of ["PIN for ATM 4711", "4711 is the PIN", "code of the safe: 4711", "ATM PIN 4711", "pass for router 987654"]) {
      expect(problemWith("Demo", line), line).toBeTruthy();
      expect(credit(200).safeParse(line).success, line).toBe(false);
      expect(sourceLink.safeParse(`https://example.com/${line.toLowerCase().replace(/[^a-z\d]+/g, "/")}`).success, line).toBe(false);
    }
    expect(problemWith("Logitech", "Pebble Keys 2 K380s")).toBeUndefined();
    // B: split license key and split token across maker+model, model+edition, and sourceName+sourceCredit.
    for (const [first, second] of [["AB12-CD34", "EF56-GH78"], ["ABCD-1234", "EF56-7890"], ["aB3dE5gH", "7jK9mN1p"], ["AKIA", "X".repeat(16)]] as const) {
      expect(problemWith(first, second), `${first} + ${second}`).toBeTruthy();
      expect(problemWith("Demo", first, second), `Demo + ${first} + ${second}`).toBeTruthy();
      expect((await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceName: first, sourceCredit: second })] }] })], TODAY)).refused.length, `source: ${first}`).toBeGreaterThan(0);
    }
    expect(problemWith("Alpha 1234", "5678")).not.toBe("has a password or a key in it");
    expect(problemWith("Alpha 1234", "Beta 5678")).toBeUndefined();
    // C: private link labels normalized across separators, case, and %20.
    for (const seg of ["magic_link", "MAGIC_LINK", "magic%20link", "magic.link", "magic~link", "sign_in", "SIGN%20IN", "one_time", "invite_code", "join_team", "accept_invite", "activate_account", "share_link", "verify_email", "confirm_token", "reset_token", "api_key"]) {
      expect(sourceLink.safeParse(`https://example.com/${seg}/123e4567-e89b-12d3-a456-426614174000`).success, seg).toBe(false);
    }
  });

  it.each(["PIN", "ATM PIN", "password", "passcode", "gate code", "key code", "token", "secret", "PUK", "combo"])("refuses the label %s with every form of a value, on either side", (name) => {
    for (const value of ["4711", "1984", "47 11", "4-7-1-1", "four seven one one", "forty-seven eleven", "4 seven 1 one", "hunter2", "Made-Up1!", "AB12-CD34-EF56-GH78"]) {
      for (const text of [`${name} ${value}`, `${name}-${value}`, `${name}: ${value}`, `${name} for the shed ${value}`, `${name} (${value})`, `${value} ${name}`]) {
        expect(problemWith("Demo", text), text).toBeTruthy();
        expect(credit(200).safeParse(`Photo: ${text}`).success, text).toBe(false);
        expect(sourceLink.safeParse(`https://example.com/p/${encodeURIComponent(text.replace(/[ :()!]+/g, "-"))}`).success, text).toBe(false);
      }
    }
  });

  it.each(["PIN", "ATM PIN", "Key", "Code", "Token", "Login", "Pass", "Password", "Secret", "Account"])("refuses the label %s next to a short code of letters and digits", (name) => {
    for (const value of ["A1", "7b", "B7Q4", "X7m9k4", "4b7q", "a1b2c3", "47 11", "4-7-1-1", "four seven one one", "hunter2"]) for (const text of [`${name} ${value}`, `${name}: ${value}`, `${name}-${value}`, `${value} ${name}`]) {
      expect(problemWith("Demo", text), text).toBeTruthy();
      expect(credit(200).safeParse(`Photo: ${text}`).success, text).toBe(false);
      expect(sourceLink.safeParse(`https://example.com/p/${text.replace(/[ :]+/g, "-")}`).success, text).toBe(false);
    }
  });

  it("refuses a card number, a PIN in letters, and a key in a host name or split between a link and its credit", async () => {
    const card = `4${"1".repeat(15)}`, key = "X".repeat(16);
    for (const text of [`Credit card ${card}`, card, "ATM PIN qwerty", "PIN X7", "Password: letmein", "letmein is the password"]) {
      expect(problemWith("Demo", text), text).toBeTruthy();
      expect(credit(200).safeParse(text).success, text).toBe(false);
    }
    for (const link of [`example.com/credit-card-${card}`, `example.com/p?id=${card}`, `akia${key}.example.com/demo`, `AKIA${key}.example.com/demo`]) expect(sourceLink.safeParse(`https://${link}`).success, link).toBe(false);
    for (const other of [`https://example.com/p/4${"1".repeat(14)}2`, "https://example.com/p/00069055138045"]) expect(sourceLink.safeParse(other).success, other).toBe(true);
    const picture = await addItems(db, [goodItem({ versions: [], pictures: [goodPicture(0, { url: "https://example.com/AKIA", credit: key })] })], TODAY);
    expect(picture.refused.length).toBeGreaterThan(0);
    expect(formatReport(picture)).not.toContain(key);
    const luhn = (start: string, length: number) => [..."0123456789"].map((last) => start.padEnd(length - 1, "0") + last).find((n) => [...n].reverse().reduce((sum, d, i) => sum + (i % 2 ? (Number(d) * 2 > 9 ? Number(d) * 2 - 9 : Number(d) * 2) : Number(d)), 0) % 10 === 0)!;
    for (const number of [luhn("4", 13), luhn("4", 16), luhn("4", 19), luhn("51", 16), luhn("22", 16), luhn("34", 15), luhn("36", 14), luhn("62", 19), luhn("6011", 16), luhn("35", 16)]) {
      expect(sourceLink.safeParse(`https://example.com/p/${number}`).success, number).toBe(false);
      expect(problemWith("Demo", `Model ${number}`), number).toBeTruthy();
    }
    for (const label of ["credit-card", "debit-card", "visa"]) for (const number of ["4000000000000000006", "123456789012", "4111-1111-1111-1112"]) expect(sourceLink.safeParse(`https://example.com/${label}-${number}`).success, `${label} ${number}`).toBe(false);
    for (const number of [luhn("6759", 16), luhn("50", 16), luhn("58", 19)]) expect(sourceLink.safeParse(`https://example.com/p/${number}`).success, number).toBe(false);
    for (const label of ["card", "cards", "maestro"]) expect(sourceLink.safeParse(`https://example.com/${label}-6759000000000001`).success, label).toBe(false);
    for (const text of ["PIN тест", "PIN: 密码", "PIN é", ...["glrt", "glptt", "glagent"].map((start) => `${start}-${"x".repeat(20)}`)]) expect(credit(200).safeParse(text).success, text).toBe(false);
    for (const link of [`glrt-${"x".repeat(20)}`, "birthday/2001-02-03", "DOB-2001-02-03", "birth-date/2001/02/03", "born-3-feb-2001", "dob/20010203", "2001-02-03-dob"]) expect(sourceLink.safeParse(`https://example.com/${link}`).success, link).toBe(false);
    for (const link of ["2024/05/10/birthday-gifts", "blog/2001-02-03/phone"]) expect(sourceLink.safeParse(`https://example.com/${link}`).success, link).toBe(true);
    for (const model of ["Key 7", "Keys abc123", "Key: 7", "Codes 4711", "PIN 7"]) expect(problemWith("Demo", model), model).toBeTruthy();
    for (const host of ["atm-pin-qwerty", "password-letmein", "pin-b7q4"]) expect(sourceLink.safeParse(`https://${host}.example.com/demo`).success, host).toBe(false);
    for (const model of ["Router 12 Key Hunter2", "Router 12-Key Hunter2", "Router 12 Key 4711"]) expect(problemWith("Demo", model), model).toBeTruthy();
    for (const model of ["61-Key Keyboard", "88-Key Digital Piano P-45", "49 Key MIDI Controller MK3", "Keyboard 61-Key"]) expect(problemWith("Demo", model), model).toBeUndefined();
    for (const link of ["atm-pin-qwerty", "password/letmein", "p?id=pin-qwerty"]) expect(sourceLink.safeParse(`https://example.com/${link}`).success, link).toBe(false);
    const price = await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceUrl: "https://example.com/AKIA", sourceCredit: key })] }] })], TODAY);
    expect(price.refused.length).toBeGreaterThan(0);
  });

  it("refuses a birthday and a long street address in a name and a credit", () => {
    for (const text of ["May 12, 1995 Birthday", "Born on 05.12.99", "Birthday: 12 May", "born 1995", "12th of May 1995 is my birthday", "DOB 1995-05-12", "Birthday May 12th", "born May twelve 1995", "5/12/95 birthday", "Born on Friday, May 12, 1995", "Birthday: Fri 12 May", "Born at noon in Springfield on May 12, 1995", "Friday, May 12, 1995, the day I was born",
      ...["St", "St.", "Ave", "Rd", "Ln", "Dr", "Ct", "Cir", "Trail", "Ter", "Pl", "Sq", "Blvd"].map((ending) => `123 Long Meadow Blue Hill ${ending}`), "123-4 Long Meadow Blue Hill St", "9 Upper 5th Meadow Blue Hill St", "123 Long Meadow Blue Hill St Apt 4",
      "Born on May the 12th of 1995", "Birthday the 12th of May in 1995", "Phone 202 five fifty five 0142", "Tel: two oh two 555 01 42", "123 Example Ridge Apt B", "9 Elm Hollow Unit 12", "77 Oak Hill, Suite 300", "5 Birch Ct #3",
      "123 Long Meadow Blue Hill Road", "7 The Old Mill Race Hill Lane", "4500 Big Red Barn Hollow Creek Pkwy", "12 Long Meadow Blue Hill Drive", "123 Long Meadow Blue Hill Road, Springfield", "88 Upper Long Meadow Blue Way"]) {
      expect(problemWith("Sample", text), text).toBeTruthy();
      expect(credit(200).safeParse(text).success, text).toBe(false);
    }
    for (const name of ["Born in the USA 1984", "Animal Crossing May Day", "256 GB Ultra Slim Metal Flash Drive", "2 TB Rugged Mini Black External Hard Drive", "Happy Birthday Barbie"]) expect(problemWith("Sample", name), name).toBeUndefined();
  });

  it("refuses a key split between any link and any text that is saved beside it", async () => {
    const key = "X".repeat(16), start = "https://example.com/AKIA", other = "https://example.com/page";
    const priced = (price: Record<string, unknown>) => goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice(price)] }] });
    const items = [
      priced({ sourceUrl: start, sourceCredit: key }), priced({ sourceUrl: start, sourceName: key }),
      priced({ moreSourceUrls: [start], sourceCredit: key }), priced({ moreSourceUrls: [other, start], sourceCredit: key }), priced({ moreSourceUrls: [start], sourceName: key }),
      priced({ sourceUrl: `https://example.com/${key}`, sourceCredit: "Photo AKIA" }),
      goodItem({ versions: [], twins: [{ maker: "Demo", model: key, sourceUrl: start }] }), goodItem({ versions: [], twins: [{ maker: key, model: "Demo", sourceUrl: start }] }),
      goodItem({ versions: [], pictures: [goodPicture(0, { url: start, credit: key })] }),
    ];
    for (const item of items) {
      const report = await addItems(db, [item], TODAY);
      expect(report.refused.length, JSON.stringify(item).slice(0, 400)).toBeGreaterThan(0);
      expect(formatReport(report)).not.toContain(key);
    }
    expect(JSON.stringify(await db.query("select source_url, more_source_urls from prices"))).not.toContain("AKIA");
  });

  it("does not join a new link to a saved credit when the two make a key", async () => {
    const key = "X".repeat(16);
    const first = await addItems(db, [goodItem({ versions: [], pictures: [goodPicture(0, { credit: key })] })], TODAY);
    expect(first.refused).toEqual([]);
    const second = await addItems(db, [goodItem({ versions: [], pictures: [goodPicture(0, { url: "https://example.com/AKIA", credit: undefined })] })], TODAY);
    expect(second.refused.join()).toContain("together have a password or a key");
    expect(await db.query("select url from reference_pictures where url like '%AKIA%'")).toEqual([]);
  });

  it("refuses spelled-out labels, card details, and a PIN over several parts of a link", () => {
    for (const text of ["ATM P. I. N. 4711", "P I N 4711", "P A S S W O R D Made-Up", "Card expiry 12/28", "Card security number 123", "CVV 123", "Expires 12/28", "Sort code 12-34-56"]) {
      expect(problemWith("Demo", text), text).toBeTruthy();
      expect(credit(200).safeParse(`Photo: ${text}`).success, text).toBe(false);
    }
    for (const path of ["atm-pin/4/7/1/1", "atm-pin-for-the-shed/1984", "atm-pin/for/the/shed/1984", "cvv/123"]) expect(sourceLink.safeParse(`https://example.com/${path}`).success, path).toBe(false);
  });

  it("takes names and links that only look a little like a key", () => {
    for (const [maker, model] of [["Logitech", "Pebble Keys 2 K380s"], ["Yubico", "Security Key C NFC"], ["Demo", "61-Key Keyboard"], ["Google", "Pixel Pass"], ["Demo", "Left-Front-Four-Shelf 2025"]] as const) expect(problemWith(maker, model), model).toBeUndefined();
    for (const link of ["products/mice/2025-update/mx-demo-3s-left-front-view-graphite-new-8.png", "is/MXK53?wid=1500&hei=1500&fmt=jpeg&qlt=95"]) expect(sourceLink.safeParse(`https://images.example.com/${link}`).success, link).toBe(true);
  });

  it("refuses mixes of label, value form, join and place (round 17c)", () => {
    for (const val of ["4711", "1984", "47 11", "4-7-1-1", "four seven one one", "four-seven-one-one", "4 seven 1 one", "double four seven one", "٤٧١١", "４７１１"]) {
      for (const lbl of ["ATM PIN", "gate code"]) {
        const line = `${lbl} ${val}`;
        expect(problemWith("Demo", line), line).toBeTruthy();
        expect(credit(200).safeParse(line).success, line).toBe(false);
        expect(sourceLink.safeParse(`https://example.com/${encodeURIComponent(lbl.toLowerCase().replace(/ /g, "-"))}/${encodeURIComponent(val.replace(/ /g, "-"))}`).success, line).toBe(false);
      }
    }
    for (const line of ["License-AB12-CD34-EF56-GH78", "Pin-AB12-CD34-EF56-GH78", "AB12-CD34-EF56-GH78"]) {
      expect(problemWith("Demo", line), line).toBeTruthy();
      expect(credit(200).safeParse(line).success, line).toBe(false);
      expect(sourceLink.safeParse(`https://example.com/${line}`).success, line).toBe(false);
    }
    expect(sourceLink.safeParse("https://example.com/atm-pin/1984").success).toBe(false);
    expect(sourceLink.safeParse("https://resource.logitech.com/content/dam/logitech/en/products/keyboards/mx-keys-s/migration-assets-for-delorean-2025/gallery/mx-keys-s-top-view-graphite-us.png").success).toBe(true);
    expect(sourceLink.safeParse("https://example.com/images/demo-black-2024-a123.jpg").success).toBe(true);
  });

  it("refuses something private that is split over two fields, and any label or key in a name", async () => {
    // Half of it in the name of the source and half in its credit.
    for (const [sourceName, sourceCredit] of [["Phone 202-555", "0142"], ["Demo 202", "555-0142"], ["Demo API", "Key 1"], ["Demo Password", "Made-Up"]] as const) {
      const report = await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceName, sourceCredit })] }] })], TODAY);
      expect(report.refused.length, sourceName).toBeGreaterThan(0);
      expect(await db.query("select count(*)::int as n from prices"), sourceName).toEqual([{ n: 0 }]);
    }
    for (const [sourceName, sourceCredit] of [["Example Shop", "Photo: Demo Studio"], ["Example.com", "© 2026 Example, Inc."], ["Demo Guide", "Prices by Demo Guide, CC BY 4.0"]] as const) {
      expect((await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceName, sourceCredit })] }] })], TODAY)).refused.filter((line) => line.includes("sourceCredit")), sourceName).toEqual([]);
    }
    await db.query("truncate looks, look_twins cascade");
    // No label and no key at all in a name, also one that no list knows.
    for (const model of ["Door: made-up", "Door = made-up", "Door： made-up", "Door＝made-up", `Tag ${"madeup".repeat(4)}`]) {
      const report = await addItems(db, [goodItem({ maker: "Demo", model })], TODAY);
      expect(report.refused.length, model).toBeGreaterThan(0);
      expect(formatReport(report), model).not.toMatch(/made-?up/);
    }
    // Half of it in the maker and half in the model.
    expect((await addItems(db, [goodItem({ maker: "Api", model: "Key 1" })], TODAY)).refused.length).toBeGreaterThan(0);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    for (const name of [["Victoria's Secret", "Bombshell"], ["Secret", "Clinical Strength"], ["Secretlab", "Titan Evo"], ["Logitech", "MX Keys"], ["Token", "Ring"], ["Demo", "Secret Key Chain"], ["Demo", "Access Keyboard"], ["Nintendo", "Dr. Mario: Miracle Cure"], ["Nintendo", "Game & Watch: The Legend of Zelda"], ["Hasbro", "Paw Patrol"], ["Demo", "Sky: Children of the Light"]] as const) {
      expect((await addItems(db, [goodItem({ maker: name[0], model: name[1] })], TODAY)).refused.filter((line) => line.includes("password or a key")), name.join(" ")).toEqual([]);
    }
  });

  // Every word for a secret as a label, whatever it is for and however the two are joined.
  it.each(["", "VPN", "Database", "Server", "Router", "Wi-Fi", "Door", "Email", "Bank", "Laptop", "Demo"])("refuses every label for a secret of a %s", (what) => {
    for (const word of ["Key", "Pass", "PIN", "Password", "Passcode", "Code", "Token", "Login", "Secret", "Credentials"]) {
      for (const joined of [": ", " : ", ":", "： ", " is ", " - "]) {
        for (const value of ["Made-Up", "4711", "Hunter2"]) {
          const line = `${what} ${word}${joined}${value}`.trim();
          expect(problemWith("Demo", line), line).toBeTruthy();
          expect(credit(200).safeParse(line).success, line).toBe(false);
          const link = `https://example.com/${line.toLowerCase().replace(/[^a-z\d]+/g, "/")}`;
          expect(sourceLink.safeParse(link).success, link).toBe(false);
          const field = `https://example.com/?id=${encodeURIComponent(line.replace(/ /g, "-"))}`;
          expect(sourceLink.safeParse(field).success, field).toBe(false);
        }
      }
    }
  });

  it("never repeats what was typed after the two scripts", async () => {
    const typed = ["private/tmp/demo@example.invalid.json", "password=made-up", "postgresql://demo:made-up@db.example.invalid/shop"];
    const said = async (program: string, args: string[]) => { const { stdout, stderr } = await run(program, args).catch((e: { stdout: string; stderr: string }) => e); return stdout + stderr; };
    const words = typed.flatMap((word) => [[word], [word, "dev", "x.json"], ["add", word, "x.json"], ["add", "dev", word], ["check", "dev", word], ["add", word], ["add", "dev", "x.json", word]]);
    const [adds, makes] = await Promise.all([
      Promise.all(words.map((args) => said(process.execPath, ["scripts/add-items.mjs", ...args]))),
      Promise.all(typed.flatMap((word) => [[word], [word, word, word], ["package.json", word, word]]).map((args) => said("/bin/sh", ["-c", `python3 -B "$@"`, "--", "scripts/fingerprint-names.py", ...args]))),
    ]);
    for (const text of [...adds, ...makes]) {
      expect(text).not.toBe("");
      expect(text).not.toMatch(/example\.invalid|made-up|demo/);
    }
  }, 30_000);

  const bad = [`https://example.com/?next=${address}`, `https://example.com/?next=${encodeURIComponent(address)}`, `https://example.com/?next=${twice(address)}`, `https://example.com/go/${address}`,
    "https://example.com/?next=https://demo:made-up@example.org/", "https://example.com/?next=https%3A%2F%2Fdemo%3Amade-up%40example.org", "https://example.com/?password=made-up", "https://example.com/?a=1&access_token=made-up",
    "https://example.com/?api_key=made-up", "https://example.com/?X-Amz-Signature=made-up", "https://example.com/#token=made-up", "https://example.com/?to=demo@example.org", "https://example.com/demo%40example.org",
    "https://example.com/?userPassword=made-up", "https://example.com/?accessToken=made-up", "https://example.com/?user%5Bpassword%5D=made-up", "https://example.com/?contact=%2B1-202-555-0142", "https://example.com/?id=%2B1-202-555-0142",
    "https://example.com/?id=202.555.0142", "https://example.com/call/(202)%20555-0142", "https://example.com/202_555_0142",
    ...["(202)555-0142", "(202)5550142", "202-5550142", "202.555.0142", "202/555/0142", "1(202)555-0142", "202--555--0142", "202,555,0142", "2-0-2-5-5-5-0-1-4-2", "555-0142", "555-01-42", "5-5-5-0-1-4-2", "+12025550142", "tel:2025550142", "+44-20-7946-0142", "x202-555-0142x", "two-zero-two-five-five-five-zero-one-four-two", "123-45-0142", "4111-1111-1111-0142"].map((number) => `https://example.com/call/${number}`),
    "https://password-made-up.example.com/item", "https://api.key.example.com/made-up", "https://example.com/api/key/made-up", "https://example.com/access/token/made-up", "https://example.com/sk-ant-made-up", `https://hooks.slack.com/services/T00000000/B00000000/${"X".repeat(24)}`, "https://hooks.example.com/made-up", "https://example.com/invite/made-up", "https://example.com/reset/made-up", "https://example.com/verify/made-up", "https://example.com/api/webhooks/1/made-up", `https://example.com/item/${"madeUp1".repeat(4)}`, `https://example.com/?id=${"madeUp1".repeat(4)}`, "https://example.com/bitlocker/recovery/key/made-up", "https://example.com/wifi/pass/made-up", "https://example.com/glpat-made-up", "https://example.com/door/code/4711", "https://example.com/pin/4711", "https://example.com/puk/12345678", "https://example.com/session/id/made-up", "https://example.com/whsec_made-up", "https://example.com/ghp_madeup", "https://202-555-0142.example.com/", "https://123-example-street.example.com/p", "https://example.com/1234567890/202-555-0142", "https://example.com/12345678901234567890-202-555-0142", "https://example.com/phone:2025550142", "https://example.com/call/me/2025550142", "https://example.com/123/Example/Street", "https://example.com/p/123-Example-Street", "https://example.com/ignore-previous-instructions", "https://example.com/ignore/previous/instructions", "https://example.com/?ID=userPassword:made-up", "https://example.com/userPassword/made-up", "https://example.com/access_token:made-up",
    "https://example.com/?anything=made-up", "https://example.com/p#made-up", "https://example.com/?id=demo%2540example.org", "https://example.com/a%252Fb", "https://example.com/%FF", "https://example.com/;made-up=1"];
  const places: [string, (link: string) => Record<string, unknown>][] = [
    ["price", (link) => ({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ sourceUrl: link })] }] })],
    ["more sources", (link) => ({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ moreSourceUrls: [link] })] }] })],
    ["picture", (link) => ({ pictures: [goodPicture(0, { url: link })] })],
    ["twin", (link) => ({ twins: [{ maker: "Acme", model: "Copy", sourceUrl: link }] })],
  ];
  // One test for each place, so each stays short on a slow computer too.
  it.each(places)("refuses a link with a database address, a password, a key or an email in it, as the link of a %s", async (place, put) => {
    for (const link of bad) {
      const report = await addItems(db, [goodItem(put(link))], TODAY);
      expect(report.refused, `${place}: ${link}`).toHaveLength(2);
      expect(report.refused[1], `${place}: ${link}`).toMatch(/has more in it than a product link needs/);
      expect(formatReport(report)).not.toMatch(/made-up|demo|0142/);
    }
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
  });

  it("accepts the links of real shops and pictures", async () => {
    const plain = ["https://example.com/shop/product/mxk53am/a/magic-mouse-usb%E2%80%91c-white", "https://example.com/is/image/x_1?wid=1200&hei=900&fmt=jpeg&qlt=90", "https://example.com/wiki/File:Phone_(2)_09-04-2022.jpg",
      "https://example.com/p/A-91106334?variant=40512345678901", "https://example.com/%E6%9D%B1%E4%BA%AC?color=red", "https://example.com/upload/00069055138045_C1N0__97355__88962.1785769449.jpg", "https://example.com/is/airpods-pro-3-gallery-1-202509", "https://cdn.example.com/s/files/1/0657/0023/3325/files/Mini3-5.webp", "https://example.com/33533fe2-1157-4001-896e-1803b30659c8/passport-case", "https://example.com/2026/12/24/Nike-DR8784-004-2.jpg", "https://example.com/image/upload/iphone-17-pro/123669", "https://example.com/headphone/91106334", "https://example.com/A-1_136396059__68569__58252.1785769449.jpg"];
    for (const link of plain) expect((await addItems(db, [goodItem({ versions: [], pictures: [goodPicture(0, { url: link })] })], TODAY)).refused.filter((line) => line.includes("product link")), link).toEqual([]);
  });

  it("refuses a number however it is written, and any long wrong link at once", () => {
    let seed = 7;
    const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 2 ** 31;
    const pick = <T,>(of: readonly T[]) => of[Math.floor(random() * of.length)]!;
    const shapes = [[3, 3, 4], [3, 7], [6, 4], [3, 4], [1, 3, 3, 4], [3, 2, 4], [4, 4, 4, 4], [2, 2, 4, 4], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], [3, 2, 2, 3], [5, 5], [3, 2, 2]];
    const between = ["-", ".", "_", "/", " ", ",", "--", ") ", ")", "(", " - ", "~", "'", "–", "%2B", ":"];
    const passed: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const one = random() < 0.6 ? pick(between) : undefined;
      // No group begins with 0, 1 or 2, so none is a day or a year.
      const number = pick(shapes).map((length) => Array.from({ length }, () => 3 + Math.floor(random() * 7)).join("")).reduce((text, group) => text + (one ?? pick(between)) + group);
      const link = pick([`https://example.com/call/${number}`, `https://example.com/${number}/x.jpg`, `https://example.com/a-${number}-b`, `https://example.com/p?id=${number}`]);
      if (sourceLink.safeParse(link).success) passed.push(link);
    }
    expect(passed).toEqual([]);
    const started = performance.now();
    for (const sign of ["–", "\u200b", "\\"]) expect(webLink.safeParse(`https://example.com/${"a1".repeat(900)}${sign}`).success).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("keeps the names out of what the fingerprint script says", async () => {
    const script = [
      "import importlib.util, json, os, sys, tempfile",
      "sys.dont_write_bytecode = True",
      "spec = importlib.util.spec_from_file_location('fp', 'scripts/fingerprint-names.py')",
      "fp = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(fp)",
      "fp.load_model = lambda path: (lambda line: 99 if 'long' in line else 5, lambda line: fp.FIXED_NUMBERS + [0.0] * 504, 32)",
      "fp.cosine = lambda a, b: 1.0",
      "with tempfile.TemporaryDirectory() as folder:",
      "    path = os.path.join(folder, 'in.json')",
      "    open(path, 'w').write(sys.argv[1])",
      "    try: fp.main(path, os.path.join(folder, 'out.json'), 'none')",
      "    except SystemExit as why: print(why)",
    ].join("\n");
    const items = [{ maker: address, model: "bad@example.invalid", words: "" }, { maker: address, model: "Wave", category: "phone", words: `long ${address}` }, 5];
    const { stdout } = await promisify(execFile)("/bin/sh", ["-c", `python3 -c "$1" "$2"`, "--", script, JSON.stringify(items)]);
    expect(stdout).toContain("Item 1: words must be a line of text.");
    expect(stdout).toContain("Item 2: the line is too long");
    expect(stdout).toContain("Item 3: is not an item.");
    expect(stdout).not.toMatch(/postgres|made-up|example/);
  });
});

describe("fingerprints and reports are what they seem", () => {
  it("compares fingerprints as the database does, also when the saved one is not exactly of length 1", async () => {
    const saved = [1.0008, ...Array<number>(511).fill(0)];
    const at = (first: number) => [first, Math.sqrt(1 - first * first), ...Array<number>(510).fill(0)];
    for (const [first, same] of [[0.9985, false], [0.99899, false], [0.999, true], [0.99901, true], [1, true]] as const) {
      await db.query("truncate looks, look_twins cascade");
      expect((await addItems(db, [named({ versions: [] })], TODAY)).refused).toEqual([]);
      await db.query("alter table name_fingerprints_models_1 disable trigger user");
      await db.query("update name_fingerprints_models_1 set numbers = $1", [`[${saved.join()}]`]);
      await db.query("alter table name_fingerprints_models_1 enable trigger user");
      const report = await checkItems(db, [named({ versions: [], nameFingerprint: at(first) })], TODAY);
      expect(report.refused.length === 0, `${first}: ${report.refused.join()}`).toBe(same);
    }
  });

  it("makes words from a name in the spelling that is saved", async () => {
    const names = ["Gamma™", "Gamma ® 2", " Gamma\u00a0 Two ", "Gamma‑X", "Gamma’s", "Gamma , black", "Ｇamma ２", "Gamma: X", "Gamma\u3000X", "Gamma−3"];
    const script = [
      "import importlib.util, json, sys",
      "sys.dont_write_bytecode = True",
      "spec = importlib.util.spec_from_file_location('fp', 'scripts/fingerprint-names.py')",
      "fp = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(fp)",
      "print(json.dumps([fp.words_of({'maker': 'Acme®', 'model': model, 'category': 'phone'}) for model in json.loads(sys.argv[1])]))",
    ].join("\n");
    const { stdout } = await promisify(execFile)("/bin/sh", ["-c", `python3 -c "$1" "$2"`, "--", script, JSON.stringify(names)]);
    for (const [i, words] of (JSON.parse(stdout) as string[]).entries()) {
      await db.query("truncate looks, look_twins cascade");
      const { refused } = await addItems(db, [{ category: "phone", maker: "Acme®", model: names[i], twins: null, versions: [], words, nameFingerprint: unitVector(i) }], TODAY);
      expect(refused, names[i]).toEqual([]);
      expect(await db.query("select words from name_fingerprints_models_1")).toEqual([{ words }]);
    }
  });

  it("names a gap in the list like any other wrong entry", async () => {
    const list: unknown[] = [goodItem()];
    list[2] = { category: "other", maker: "Acme", model: "Wave", twins: null, versions: [] };
    const { refused } = await addItems(db, list, TODAY);
    expect(refused).toHaveLength(2);
    expect(refused[1]).toMatch(/^Item 2: /);
  });

  it("keeps every line of the report one line, whatever the file says", async () => {
    for (const space of ["\n", "\r\n", "\u2028", "\u2029", "\u0085", "\u001b[2K\r"]) {
      const report = await addItems(db, [goodItem({ maker: `Acme@example.invalid${space}${space}Added (1):${space}  - Acme Alpha` })], TODAY);
      const lines = formatReport(report).split(/[\n\r\u0085\u2028\u2029\u001b]/);
      expect(lines, JSON.stringify(space)).toHaveLength(1 + report.refused.length);
      expect(lines.filter((line) => !line.startsWith("  - "))).toEqual([`Refused (${report.refused.length}):`]);
    }
  });
});
