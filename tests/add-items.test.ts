import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addItems, checkItems, formatReport } from "@/catalogue/add";
import type { WritingDb } from "@/db/client";
import { match } from "@/server/match";
import { testDb } from "./test-db";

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

let db: WritingDb;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  await db.query("truncate looks, look_twins cascade");
});

const NOTHING = "Nothing about this item was changed. Correct what is listed here and run the file again.";
const everything = () => Promise.all(["looks", "versions", "prices", "reference_pictures", "fingerprints_models_1", "name_fingerprints_models_1", "look_twins", "outside_twins"]
  .map(async (table) => [table, await db.query(`select to_jsonb(t) as row from ${table} t order by to_jsonb(t)::text`)] as const));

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

  it("refuses a bad name and skips the whole item, while saving other good items", async () => {
    const report = await addItems(
      db,
      [
        goodItem({ maker: "demo@example.invalid", model: "Bad Phone" }),
        goodItem({ maker: "Apple", model: "iPhone 15 Pro" }),
      ],
      TODAY,
    );
    expect(report.refused.length).toBeGreaterThanOrEqual(1);
    expect(report.refused.some((r) => r.includes("Bad Phone") || r.includes("demo@example.invalid"))).toBe(true);
    expect(await db.query("select maker, model from looks")).toEqual([{ maker: "Apple", model: "iPhone 15 Pro" }]);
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
    expect(report.refused).toHaveLength(6);
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(report.refused.some((r) => r.includes("version") && r.includes("memory"))).toBe(true);
    expect(report.refused.some((r) => r.includes("price") && r.includes("pricedOn") && r.includes("future"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("url") && r.includes("https"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("fingerprint"))).toBe(true);
    expect(report.refused.some((r) => r.includes("Galaxy S24 Ultra") && r.includes("source link"))).toBe(true);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from prices")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 0 }]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);

    const badTwin = await addItems(db, [goodItem({ twins: [{ maker: "Samsung", model: "Galaxy S24 Ultra" }] })], TODAY);
    expect(badTwin.refused).toHaveLength(2);
    expect(badTwin.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(badTwin.refused[1]).toContain("Galaxy S24 Ultra");
    expect(badTwin.refused[1]).toContain("source link");
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
  });

  it("refuses unknown fields", async () => {
    const report = await addItems(db, [goodItem({ extraField: "nope" })], TODAY);
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toContain("extraField");
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
  });

  it("leaves nothing behind when a failure happens in the middle of saving an item", async () => {
    const failingDb: WritingDb = {
      query: db.query,
      together: async (steps) => db.together([...steps, ["select 1 / 0"]]),
    };
    const report = await addItems(failingDb, [goodItem()], TODAY);
    expect(report.refused.length).toBe(1);
    expect(report.added).toEqual([]);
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
    expect(older.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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
    expect(same.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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
    expect(report.refused.length).toBe(1);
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
    expect(withoutDiff.refused.length).toBe(1);
    expect(withoutDiff.refused[0]).toContain("Model O Wireless");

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
        { maker: "Google", model: "Pixel 8 Pro" }, // in this file, but refused there -> none of a's twins are saved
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
    const ofA = report.refused.filter((line) => line.startsWith("Apple iPhone 15 Pro"));
    expect(ofA).toHaveLength(3);
    expect(ofA[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(ofA.some((line) => line.includes("Its twin Google Pixel 8 Pro is refused in this file, so this item is not saved either."))).toBe(true);
    expect(ofA.some((line) => line.includes("Its twin Apple iPhone 14 Pro is refused in this file, so this item is not saved either."))).toBe(true);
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
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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
    expect(dupVersion.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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

  it("refuses only the failing item when a database query outside together throws", async () => {
    let calls = 0;
    const flakyDb: WritingDb = {
      query: async <Row>(text: string, params?: unknown[]) => {
        if (text.includes("similar_looks") && calls++ === 0) throw new Error("postgres://u:secret@h/db failed");
        return db.query<Row>(text, params);
      },
      together: db.together,
    };
    const report = await addItems(
      flakyDb,
      [goodItem({ maker: "Apple", model: "iPhone 15 Pro" }), goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] })],
      TODAY,
    );
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toContain("iPhone 15 Pro");
    expect(report.refused[0]).not.toContain("secret");
    expect(await db.query("select maker, model from looks")).toEqual([{ maker: "Google", model: "Pixel 9" }]);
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
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(report.refused[1]).toContain("used price");
    expect(report.refused[1]).toContain("different facts");
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select twins_checked_at from looks")).toEqual([{ twins_checked_at: null }]);

    // Mismatched twins array
    const mismatch = await checkItems(db, [goodItem({ twins: [] })], TODAY);
    expect(mismatch.refused).toHaveLength(2);
    expect(mismatch.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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
    expect(missing.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(missing.refused[1]).toContain(unknownSha.slice(0, 8));
    expect(missing.refused[1]).toContain("not saved");

    const overlap = await checkItems(db, [goodItem({ pictures: [pic0], wrongPictures: [pic0.sha256] })], TODAY);
    expect(overlap.removed).toEqual([]);
    expect(overlap.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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

  it("writes the whole report (>200,000 bytes) through a pipe before exiting with code 1", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pricey-t003-"));
    const itemsFile = join(dir, "big.json");
    const bigItems = Array.from({ length: 1_500 }, (_, i) => ({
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
           const report = await addItems({ query: async () => [], together: async () => [] }, items, "${TODAY}");
           console.log(formatReport(report));
           if (report.refused.length > 0) process.exitCode = 1;`,
        ],
        { maxBuffer: 10 * 1024 * 1024 },
      ).catch((e: { code: number; stdout: string; stderr: string }) => e);
      const res = code as { code: number; stdout: string };
      expect(res.code).toBe(1);
      expect(res.stdout.length).toBeGreaterThan(200_000);
      expect(res.stdout).toContain("Model 1499");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Round 2 fixes", () => {
  it("1. handles concurrent add and check in both orders", async () => {
    const pic0 = goodPicture(0);
    const pic1 = goodPicture(1);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);

    // Order A: add adds pic1 just before check's transaction runs -> check must NOT confirm the look.
    let firedA = false;
    const racingCheckDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!firedA) {
          firedA = true;
          await addItems(db, [goodItem({ pictures: [pic0, pic1] })], TODAY);
        }
        return db.together(steps);
      },
    };
    const checkReport = await checkItems(racingCheckDb, [goodItem({ pictures: [pic0] })], TODAY);
    expect(checkReport.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);

    // Order B: check confirms the look just before add's transaction runs -> add must clear checked_at and twins_checked_at.
    let firedB = false;
    const pic2 = goodPicture(2);
    const racingAddDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!firedB) {
          firedB = true;
          await checkItems(db, [goodItem({ pictures: [pic0, pic1] })], TODAY);
        }
        return db.together(steps);
      },
    };
    const addReport = await addItems(racingAddDb, [goodItem({ pictures: [pic0, pic1, pic2] })], TODAY);
    expect(addReport.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    // Running add again succeeds and clears checked_at and twins_checked_at.
    const retryAdd = await addItems(db, [goodItem({ pictures: [pic0, pic1, pic2] })], TODAY);
    expect(retryAdd.refused).toEqual([]);
    expect(await db.query("select checked_at, twins_checked_at from looks")).toEqual([
      { checked_at: null, twins_checked_at: null },
    ]);
  });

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
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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
  it("1. check refuses twins_checked_at when a look_twin or outside_twin is added just before together", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Apple", model: "iPhone 14 Pro", twins: [], pictures: [goodPicture(1)] });
    await addItems(db, [a, b], TODAY);

    // look_twins race
    let firedLook = false;
    const racingLookDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!firedLook) {
          firedLook = true;
          await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [{ maker: "Apple", model: "iPhone 14 Pro" }], pictures: [goodPicture(0)] })], TODAY);
        }
        return db.together(steps);
      },
    };
    const r1 = await checkItems(racingLookDb, [a], TODAY);
    expect(r1.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    expect(await db.query("select twins_checked_at from looks where model = 'iPhone 15 Pro'")).toEqual([{ twins_checked_at: null }]);

    // outside_twins race on item b
    let firedOut = false;
    const racingOutDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!firedOut) {
          firedOut = true;
          await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 14 Pro", twins: [{ maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" }], pictures: [goodPicture(1)] })], TODAY);
        }
        return db.together(steps);
      },
    };
    const r2 = await checkItems(racingOutDb, [goodItem({ maker: "Apple", model: "iPhone 14 Pro", twins: [{ maker: "Apple", model: "iPhone 15 Pro" }], pictures: [goodPicture(1)] })], TODAY);
    expect(r2.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    expect(await db.query("select twins_checked_at from looks where model = 'iPhone 14 Pro'")).toEqual([{ twins_checked_at: null }]);
  });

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

  it("3. check reports price as refused (changed meanwhile) if replaced just before together", async () => {
    await addItems(db, [goodItem()], TODAY);
    let fired = false;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!fired) {
          fired = true;
          await addItems(
            db,
            [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 49_000, pricedOn: "2026-12-22" })] }] })],
            TODAY,
          );
        }
        return db.together(steps);
      },
    };
    const report = await checkItems(racingDb, [goodItem()], TODAY);
    expect(report.checked).not.toContain("Apple iPhone 15 Pro, 256 GB, used price");
    expect(report.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    expect(await db.query("select checked_at from prices")).toEqual([{ checked_at: null }]);
  });

  it("4. add keeps a newer price saved just before together and reports it as refused", async () => {
    await addItems(db, [goodItem()], TODAY);
    let fired = false;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!fired) {
          fired = true;
          await addItems(
            db,
            [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 50_000, pricedOn: "2026-12-24" })] }] })],
            TODAY,
          );
        }
        return db.together(steps);
      },
    };
    const report = await addItems(
      racingDb,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 42_000, pricedOn: "2026-12-22" })] }] })],
      TODAY,
    );
    expect(report.refreshed).not.toContain("Apple iPhone 15 Pro, 256 GB, used price");
    expect(report.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    expect(await db.query("select low_cents, priced_on from prices")).toEqual([
      { low_cents: 50_000, priced_on: "2026-12-24" },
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
    expect(diffReport.refused[0]).toBe(`Glorious Model O- Wireless: ${NOTHING}`);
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
    expect(wpReport.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(wpReport.refused.some((r) => r.includes("wrongPictures"))).toBe(true);
    expect(await everything()).toEqual(before);
  });

  it("6. check does not report unchanged for a previously checked look if checked_at was cleared just before together", async () => {
    const pic0 = goodPicture(0);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);
    await checkItems(db, [goodItem({ pictures: [pic0] })], TODAY);

    let fired = false;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!fired) {
          fired = true;
          await db.query("update looks set checked_at = null, twins_checked_at = null");
        }
        return db.together(steps);
      },
    };
    const report = await checkItems(racingDb, [goodItem({ pictures: [pic0] })], TODAY);
    expect(report.unchanged).not.toContain("Apple iPhone 15 Pro");
    expect(report.unchanged).not.toContain("Apple iPhone 15 Pro, twins check");
    expect(report.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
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
  const STALE = "Something else changed this item meanwhile. Run the file again.";

  it("1. guard refuses add/check when another run changes a picture owner, category, similar name, version, price, or twin before together", async () => {
    const pic0 = goodPicture(0);
    const pic1 = goodPicture(1);

    const raceCases: [string, () => Promise<void>, () => Promise<void>, Record<string, unknown>][] = [
      [
        "same picture for another item",
        async () => {},
        async () => { await addItems(db, [goodItem({ maker: "Google", model: "Pixel 9", pictures: [pic0] })], TODAY); },
        goodItem({ maker: "Apple", model: "iPhone 15 Pro", pictures: [pic0] }),
      ],
      [
        "same name in another category",
        async () => {},
        async () => { await addItems(db, [goodItem({ category: "tablet", maker: "Apple", model: "iPhone 15 Pro", versions: [], pictures: [] })], TODAY); },
        goodItem({ category: "phone", maker: "Apple", model: "iPhone 15 Pro", versions: [], pictures: [] }),
      ],
      [
        "similar name",
        async () => {},
        async () => { await addItems(db, [goodItem({ maker: "Glorious", model: "Model O Wireless", category: "other", versions: [], pictures: [] })], TODAY); },
        goodItem({ maker: "Glorious", model: "Model O- Wireless", category: "other", versions: [], pictures: [] }),
      ],
      [
        "version added meanwhile",
        async () => { await addItems(db, [goodItem({ versions: [], pictures: [pic0] })], TODAY); },
        async () => { await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice()] }], pictures: [pic0] })], TODAY); },
        goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 44_000 })] }], pictures: [pic0] }),
      ],
      [
        "price changed meanwhile",
        async () => { await addItems(db, [goodItem({ pictures: [pic0] })], TODAY); },
        async () => { await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 50_000, pricedOn: "2026-12-24" })] }], pictures: [pic0] })], TODAY); },
        goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 42_000, pricedOn: "2026-12-22" })] }], pictures: [pic0] }),
      ],
      [
        "twin added meanwhile",
        async () => { await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [], pictures: [pic0] }), goodItem({ maker: "Apple", model: "iPhone 14 Pro", twins: [], pictures: [pic1] })], TODAY); },
        async () => { await addItems(db, [goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [{ maker: "Apple", model: "iPhone 14 Pro" }], pictures: [pic0] })], TODAY); },
        goodItem({ maker: "Apple", model: "iPhone 15 Pro", twins: [{ maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" }], pictures: [pic0] }),
      ],
    ];

    for (const [name, setup, interfere, item] of raceCases) {
      await db.query("truncate looks, look_twins cascade");
      await setup();
      let fired = false;
      const racingDb: WritingDb = {
        query: db.query,
        together: async (steps) => {
          if (!fired) {
            fired = true;
            await interfere();
          }
          return db.together(steps);
        },
      };
      const report = await addItems(racingDb, [item], TODAY);
      expect(report.refused.some((r) => r.includes(STALE)), name).toBe(true);
      // Running again gives the right result (no stale error).
      const retry = await addItems(db, [item], TODAY);
      expect(retry.refused.some((r) => r.includes(STALE)), `${name} retry`).toBe(false);
    }
  });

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
      [["remove", "dev", good], `"remove" is not a command: use add or check. ${usage}`],
      ...["add", "check"].flatMap((cmd): [string[], string][] => [
        [[cmd], `The database copy and the items file are missing. ${usage}`],
        [[cmd, "items.json"], `The database copy is missing, such as dev. ${usage}`],
        [[cmd, good], `The database copy is missing, such as dev. ${usage}`],
        [[cmd, "dev"], `The items file is missing. ${usage}`],
        [[cmd, good, "dev"], `The database copy comes before the items file. ${usage}`],
        [[cmd, "dev", good, "more"], `There is more than a copy and an items file. ${usage}`],
        [[cmd, "dev", absent], `The items file cannot be read: ${absent}`],
        [[cmd, "dev", broken], `The items file is not valid JSON: ${broken}`],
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
  const STALE = "Something else changed this item meanwhile. Run the file again.";
  const s24 = { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" };

  /** The other run happens once, just before the first transaction. */
  const raced = (interfere: () => Promise<unknown>): WritingDb => {
    let fired = false;
    return {
      query: db.query,
      together: async (steps) => {
        if (!fired) {
          fired = true;
          await interfere();
        }
        return db.together(steps);
      },
    };
  };

  it("1. check confirms nothing when wrongPictures names a picture that is not saved for this item", async () => {
    await addItems(db, [goodItem()], TODAY);
    const before = await everything();
    const report = await checkItems(db, [goodItem({ wrongPictures: ["f".repeat(64)] })], TODAY);
    expect(await everything()).toEqual(before);
    expect(report.checked).toEqual([]);
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
  });

  it("2a. check never takes a missing outside twin link as a match", async () => {
    await addItems(db, [goodItem({ twins: [s24] })], TODAY);
    const report = await checkItems(db, [goodItem({ twins: [{ maker: "Samsung", model: "Galaxy S24" }] })], TODAY);
    expect(report.refused).toEqual([
      `Apple iPhone 15 Pro: ${NOTHING}`,
      "Apple iPhone 15 Pro, twins check: The link of Samsung Galaxy S24 is missing.",
    ]);
    expect(await db.query("select twins_checked_at from looks")).toEqual([{ twins_checked_at: null }]);
  });

  it("2b. add saves nothing when a twin stands twice under another spelling", async () => {
    const twice = { maker: "samsung", model: "GALAXY  S24", sourceUrl: "https://example.com/other" };
    const pixel = { maker: "Google", model: "Pixel 9", sourceUrl: "https://example.com/pixel9" };
    const report = await addItems(db, [goodItem({ twins: [s24, twice, pixel] })], TODAY);
    expect(report.refused).toEqual([
      `Apple iPhone 15 Pro: ${NOTHING}`,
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
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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

  it("guard: add saves no outside twin when the twin gets its own entry just before", async () => {
    await addItems(db, [goodItem()], TODAY);
    let calls = 0;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        // The first transaction saves the item, the second its twin.
        if (++calls === 2) await addItems(db, [goodItem({ maker: "Samsung", model: "Galaxy S24", versions: [], pictures: [] })], TODAY);
        return db.together(steps);
      },
    };
    const report = await addItems(racingDb, [goodItem({ twins: [s24] })], TODAY);
    expect(report.refused).toEqual([`Apple iPhone 15 Pro, twins: ${STALE}`]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
  });

  it("guard: check confirms nothing when a named twin gets its own entry just before", async () => {
    await addItems(db, [goodItem({ twins: [s24] })], TODAY);
    const racingDb = raced(() => addItems(db, [goodItem({ maker: "Samsung", model: "Galaxy S24", versions: [], pictures: [] })], TODAY));
    const report = await checkItems(racingDb, [goodItem({ twins: [s24] })], TODAY);
    expect(report.refused).toEqual([`Apple iPhone 15 Pro: ${STALE}`]);
    expect(await db.query("select twins_checked_at from looks where maker = 'Apple'")).toEqual([{ twins_checked_at: null }]);
  });

  it("guard: add does not call an outside twin unchanged when it went away just before", async () => {
    await addItems(db, [goodItem({ twins: [s24] })], TODAY);
    let calls = 0;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (++calls === 2) await db.query("delete from outside_twins");
        return db.together(steps);
      },
    };
    const report = await addItems(racingDb, [goodItem({ twins: [s24] })], TODAY);
    expect(report.unchanged).not.toContain("Apple iPhone 15 Pro, twin Samsung Galaxy S24");
    expect(report.refused).toEqual([`Apple iPhone 15 Pro, twins: ${STALE}`]);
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
        `Apple iPhone 15 Pro: ${NOTHING}`,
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
      expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
      expect(report.refused[1]).toContain(LABEL);
    }
    expect(await savedName()).toEqual([]);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    const checked = await checkItems(db, [named({ nameFingerprint: [0, 0, 0] })], TODAY);
    expect(checked.refused).toHaveLength(2);
    expect(checked.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(checked.refused[1]).toContain(LABEL);
    expect(await checkedAt()).toEqual([]);
  });

  it("never changes what is saved: other words or other numbers are refused, nearly the same are unchanged", async () => {
    await addItems(db, [named()], TODAY);
    await checkItems(db, [named()], TODAY);
    const before = await savedName();

    const words = await addItems(db, [named({ words: "Apple iPhone 15 Pro, black phone" })], TODAY);
    expect(words.refused).toEqual([
      `Apple iPhone 15 Pro: ${NOTHING}`,
      `${LABEL}: Other words are saved for this item, and what is saved never changes.`,
    ]);
    const numbers = await addItems(db, [named({ nameFingerprint: away(0.002) })], TODAY);
    expect(numbers.refused).toEqual([
      `Apple iPhone 15 Pro: ${NOTHING}`,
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
      `Apple iPhone 15 Pro: ${NOTHING}`,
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
    // One entry for each item (round 14): an item that stands twice is refused, so it does not count.
    const twice = await addItems(db, [named(), bare, nameless, named()], TODAY);
    expect(twice.refused).toEqual(Array(2).fill("Apple iPhone 15 Pro: This item stands twice in this file (entries 1 and 4)."));
    expect(twice.recognition).toEqual(["The app could recognise 0 of 2 items once they are checked.", ...lacking]);
    const report = await addItems(db, [named(), bare, nameless], TODAY);
    expect(report.recognition).toEqual(["The app could recognise 1 of 3 items once they are checked.", ...lacking]);
    expect(formatReport(report).split("\n\n").at(-1)).toContain("Recognition (3):");
  });

  it("saves nothing over words that another run saved meanwhile", async () => {
    await addItems(db, [goodItem()], TODAY);
    let fired = false;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!fired) {
          fired = true;
          await addItems(db, [named({ words: "Apple iPhone 15 Pro, black phone" })], TODAY);
        }
        return db.together(steps);
      },
    };
    const report = await addItems(racingDb, [named()], TODAY);
    expect(report.refused).toEqual(["Apple iPhone 15 Pro: Something else changed this item meanwhile. Run the file again."]);
    expect((await savedName()).map((row) => row.words)).toEqual(["Apple iPhone 15 Pro, black phone"]);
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
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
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
    const next = goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] });
    const report = await addItems(db, [huge, next], TODAY);
    expect(report.refused).toHaveLength(22);
    expect(report.refused[0]).toBe(`Apple iPhone 15 Pro: ${NOTHING}`);
    expect(report.refused[1]).toContain("version");
    expect(report.refused[21]).toBe("Apple iPhone 15 Pro: And 149981 more refusals.");
    expect(report.added).toContain("Google Pixel 9");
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
      expect(report.refused.join("\n"), where).toContain(key);
      expect(await db.query(`select count(*)::int as n from ${table}`), where).toEqual([{ n: 0 }]);
    }
  });
});

describe("name fingerprints in a merged report and with odd input (T-022)", () => {
  const LABEL = "Apple iPhone 15 Pro, name fingerprint";

  it("never cuts the recognition lines at the limit for refusals", async () => {
    const bad = Array.from({ length: 25 }, (_, i) => named({ model: `iPhone ${i + 20}`, versions: Array(25).fill(0), pictures: [] }));
    const bare = Array.from({ length: 25 }, (_, i) => named({ model: `iPhone ${i + 50}`, versions: [], pictures: [] }));
    const report = await addItems(db, [...bad, ...bare], TODAY);
    expect(report.refused.filter((r) => r.includes("more refusals"))).toHaveLength(25);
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
  ])("refuses %s, changes nothing of that item and goes on", async (_, odd) => {
    const next = named({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] });
    const report = await addItems(db, [named(odd), next], TODAY);
    expect(report.refused).toEqual([
      `Apple iPhone 15 Pro: ${NOTHING}`,
      expect.stringContaining(`${LABEL}: `),
    ]);
    expect(report.added).toContain("Google Pixel 9, name fingerprint");
    expect(await db.query("select maker, model from looks")).toEqual([{ maker: "Google", model: "Pixel 9" }]);
    expect(await db.query("select count(*)::int as n from name_fingerprints_models_1")).toEqual([{ n: 1 }]);
    const checked = await checkItems(db, [named(odd)], TODAY);
    expect(checked.checked).not.toContain("Apple iPhone 15 Pro");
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

  it.each(changes)("1. check refuses a change of %s and leaves that part unchecked", async (_, changed, parts) => {
    await setUp();
    const report = await checkItems(db, [changed], TODAY);
    expect(report.refused.length).toBeGreaterThan(0);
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

  it.each([1, 2])("2. keeps the message of a failed save (transaction %i)", async (failing) => {
    let calls = 0;
    const failingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (++calls === failing) throw new Error("connection lost");
        return db.together(steps);
      },
    };
    const report = await addItems(failingDb, [goodItem({ twins: [outside] })], TODAY);
    expect(report.refused[0]).toBe(
      failing === 1
        ? "Apple iPhone 15 Pro: connection lost."
        : "Apple iPhone 15 Pro, twins: connection lost.",
    );
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: failing === 1 ? 0 : 1 }]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
  });

  it("2. keeps the message that something changed meanwhile", async () => {
    await addItems(db, [goodItem()], TODAY);
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        await db.query("update looks set checked_at = now()");
        return db.together(steps);
      },
    };
    const report = await checkItems(racingDb, [goodItem()], TODAY);
    expect(report.refused[0]).toBe("Apple iPhone 15 Pro: Something else changed this item meanwhile. Run the file again.");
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
  ])("add saves nothing of an item when %s is wrong, and goes on with the next one", async (_, wrong) => {
    const report = await addItems(db, [goodItem(wrong), goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(5)] })], TODAY);
    expect(await db.query("select model from looks")).toEqual([{ model: "Pixel 9" }]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
    expect(report.refused[0]).toBe("Apple iPhone 15 Pro: Nothing about this item was changed. Correct what is listed here and run the file again.");
    expect(report.refused.length).toBeGreaterThan(1);
    expect(report.added.every((line) => line.startsWith("Google Pixel 9"))).toBe(true);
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
      const report = await addItems(db, file, TODAY);
      expect(await everything()).toEqual(before);
      expect(report.added).toEqual([]);
      expect(report.refused.some((line) => line.includes("Its twin Apple iPhone 14 is refused in this file, so this item is not saved either."))).toBe(true);
    }
  });

  it("refuses only the item at which the database fails, whichever question it was, and always gives a report", async () => {
    const file = [goodItem({ pictures: [picture(0)] }), goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1)] })];
    let asked = 0;
    const counting: WritingDb = { query: ((text: string, params?: unknown[]) => { asked += 1; return db.query(text, params); }) as WritingDb["query"], together: db.together };
    await addItems(counting, file, TODAY);
    for (let failing = 1; failing <= asked; failing++) {
      await db.query("truncate looks restart identity cascade");
      let count = 0;
      const flaky: WritingDb = { query: ((text: string, params?: unknown[]) => { count += 1; return count === failing ? Promise.reject(new Error("the connection was lost")) : db.query(text, params); }) as WritingDb["query"], together: db.together };
      const report = await addItems(flaky, file, TODAY);
      const saved = await db.query("select model from looks order by id");
      expect(saved.length, `question ${failing}`).toBeGreaterThanOrEqual(1);
      expect([...report.refused, ...report.recognition].join(" ")).toContain("the connection was lost");
    }
  });

  it("counts neither of two items as unlike all others when saving them as twins fails", async () => {
    const [phone, other] = [goodItem({ twins: [] }), goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)], twins: [] })];
    await addItems(db, [phone, other], TODAY);
    await checkItems(db, [phone, other], TODAY);
    const known = () => db.query<{ n: number }>("select count(*)::int as n from looks where twins_checked_at is not null");
    expect(await known()).toEqual([{ n: 2 }]);
    const failing: WritingDb = {
      query: db.query,
      together: ((steps: Parameters<WritingDb["together"]>[0]) => steps.some(([text]) => text.includes("insert into look_twins")) ? Promise.reject(new Error("the connection was lost")) : db.together(steps)) as WritingDb["together"],
    };
    const report = await addItems(failing, [{ ...phone, twins: [{ maker: "Google", model: "Pixel 9" }] }], TODAY);
    expect(report.refused.join(" ")).toContain("the connection was lost");
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 0 }]);
    expect(await known()).toEqual([{ n: 0 }]);
  });

  it("refuses an item whose twin has a wrong entry in the same file, also with a link or when the twin is saved", async () => {
    const twin = { maker: "Google", model: "Pixel 9" };
    const other = goodItem({ ...twin, pictures: [goodPicture(1)] });
    const refused = "Apple iPhone 15 Pro: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.";
    const linked = await addItems(db, [goodItem({ twins: [{ ...twin, sourceUrl: "https://example.com/p9" }] }), { ...other, extra: 1 }], TODAY);
    expect(linked.refused).toContain(refused);
    expect(linked.added).toEqual([]);
    await addItems(db, [other], TODAY);
    const saved = await addItems(db, [goodItem({ twins: [twin] }), { ...other, extra: 1 }], TODAY);
    expect(saved.refused).toContain(refused);
    expect(saved.added).toEqual([]);
  });

  it("clears a check of the twins that another run gave between saving an item and saving its twins", async () => {
    const [phone, other, third] = [goodItem({ twins: [] }), goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)], twins: [] }), goodItem({ maker: "Sony", model: "Xperia 1", pictures: [goodPicture(2)] })];
    await addItems(db, [phone, other, third], TODAY);
    await checkItems(db, [phone, other], TODAY);
    let saves = 0;
    const between: WritingDb = {
      query: db.query,
      together: (async (steps: Parameters<WritingDb["together"]>[0]) => {
        const result = await db.together(steps);
        if (++saves === 1) await checkItems(db, [phone], TODAY);
        return result;
      }) as WritingDb["together"],
    };
    // The picture of the new twin belongs to another item, so the twin is refused, and with it the pair.
    const report = await addItems(between, [{ ...phone, twins: [{ maker: "Nokia", model: "G42", sourceUrl: "https://example.com/g42" }, { maker: "Nokia", model: "3310" }] },
      goodItem({ maker: "Nokia", model: "3310", pictures: [goodPicture(2)] })], TODAY);
    expect(report.refused.join(" ")).toContain("None of its twins were saved");
    expect(await db.query("select twins_checked_at from looks where model = 'iPhone 15 Pro'")).toEqual([{ twins_checked_at: null }]);
  });

  it("refuses whoever names a twin with one wrong entry, in every order of the file", async () => {
    const twin = { maker: "Google", model: "Pixel 9" };
    const [a, b] = [goodItem({ twins: [twin] }), goodItem({ ...twin, pictures: [goodPicture(1)] })];
    for (const file of [[a, b, { ...b, extra: 1 }], [a, { ...b, extra: 1 }, b], [{ ...b, extra: 1 }, a, b]]) {
      await db.query("truncate looks restart identity cascade");
      const report = await addItems(db, file, TODAY);
      expect(report.added.some((line) => line.startsWith("Apple"))).toBe(false);
      expect(report.refused).toContain("Apple iPhone 15 Pro: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.");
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
    expect(refused).toContain('Apple iPhone 15 Pro: Unrecognized key: "extra".');
    expect(refused).toContain("Apple iPhone 15 Pro, 256 GB: Appears twice in this item.");
    expect(refused.some((line) => line.endsWith("An item cannot be its own twin."))).toBe(true);
  });

  it("lists every wrong field of one entry, not only the first five", async () => {
    const report = await addItems(db, [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [{}] }] })], TODAY);
    const line = report.refused.find((entry) => entry.includes("price:"))!;
    for (const field of ["condition", "lowCents", "highCents", "basis", "evidenceCount", "sourceUrl", "sourceName", "pricedOn"]) expect(line).toContain(field);
  });

  it("saves all twins of an item or none", async () => {
    // The twin stands in the same file and is refused before anything is saved, so the item is refused too.
    const refusedTwin = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1, { width: 0 })] });
    const report = await addItems(db, [goodItem({ twins: [outside, { maker: "Google", model: "Pixel 9" }] }), refusedTwin], TODAY);
    expect(await db.query("select model from looks")).toEqual([]);
    expect(await db.query("select count(*)::int as n from outside_twins")).toEqual([{ n: 0 }]);
    expect(report.refused.slice(0, 2)).toEqual([
      "Apple iPhone 15 Pro: Nothing about this item was changed. Correct what is listed here and run the file again.",
      "Apple iPhone 15 Pro: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.",
    ]);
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
    expect(report.refused).toEqual([expect.stringContaining("new price: Saved, but not in the file")]);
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
    expect(report.refused[0]).toContain("Nothing about this item was changed");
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

  it("does not let a broken name elsewhere in the file stop an item with a twin", async () => {
    const pixel = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(1)] });
    for (const broken of [{ maker: "Bad\u0000", model: "One" }, { maker: "Bad", model: "x".repeat(5_000) }, { maker: 5 }, null]) {
      await db.query("truncate looks cascade");
      const report = await addItems(db, [goodItem({ twins: [{ maker: "Google", model: "Pixel 9" }] }), pixel, broken], TODAY);
      expect(report.refused.filter((line) => /iPhone|Pixel/.test(line))).toEqual([]);
      expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 2 }]);
      expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 1 }]);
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

  it("1. refuses items transitively when a twin chain ends in a refused entry", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [picture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Sony", model: "Xperia 1" }], pictures: [picture(1)] });
    const c = goodItem({ maker: "Sony", model: "Xperia 1", pictures: [picture(2, { width: 0 })] });
    const report = await addItems(db, [a, b, c], TODAY);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 0 }]);
    expect(report.refused).toContain("Apple iPhone 15: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.");
    expect(report.refused).toContain("Google Pixel 9: Its twin Sony Xperia 1 is refused in this file, so this item is not saved either.");
  });

  it("1. clears twins_checked_at when a twin only fails while saving (picture used by another item)", async () => {
    const other = goodItem({ maker: "OnePlus", model: "12", pictures: [picture(5)] });
    await addItems(db, [other], TODAY);
    const a = goodItem({ maker: "Apple", model: "iPhone 15 Pro", pictures: [picture(0)] });
    await addItems(db, [a], TODAY);
    await checkItems(db, [a], TODAY);
    expect(await db.query("select twins_checked_at is not null as ok from looks where model = 'iPhone 15 Pro'")).toEqual([{ ok: true }]);

    const badTwin = goodItem({ maker: "Google", model: "Pixel 9", pictures: [picture(5)] }); // sha already used by OnePlus 12
    const report = await addItems(db, [goodItem({ twins: [{ maker: "Google", model: "Pixel 9" }] }), badTwin], TODAY);
    expect(report.refused.some((line) => line.includes("Apple iPhone 15 Pro: None of its twins were saved"))).toBe(true);
    expect(await db.query("select model, twins_checked_at from looks where model = 'iPhone 15 Pro'")).toEqual([{ model: "iPhone 15 Pro", twins_checked_at: null }]);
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
    expect(report.refused).toContain("Apple iPhone 15 Pro: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.");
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
    expect(report.refused.some((r) => r.includes("extraTop"))).toBe(true);
    expect(report.refused.some((r) => r.includes("width"))).toBe(true);
    expect(report.refused.some((r) => r.includes("currency"))).toBe(true);
    expect(report.refused.some((r) => r.includes("extraVersion"))).toBe(true);
    expect(report.refused.some((r) => r.includes("nonsense"))).toBe(true);
    expect(report.refused.some((r) => r.includes("extraTwin"))).toBe(true);
    expect(report.refused.some((r) => r.includes("maker"))).toBe(true);
    expect(report.refused.filter((r) => r.startsWith("Item 3:"))).toHaveLength(1);
  });
});

describe("round 11", () => {
  it("1. keeps twins_checked_at when a failed twin save has no missing twins", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }], pictures: [goodPicture(1)] });
    await addItems(db, [a, b], TODAY);

    // Check both items just before the twin transaction of re-adding `a` runs.
    let togetherCalls = 0;
    let checkedMeanwhile = false;
    const racingDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        togetherCalls += 1;
        if (togetherCalls === 2) {
          checkedMeanwhile = true;
          await checkItems(db, [a, b], TODAY);
        }
        return db.together(steps);
      },
    };
    const report = await addItems(racingDb, [a], TODAY);
    expect(checkedMeanwhile).toBe(true);
    expect(report.refused.some((r) => r.includes("Something else changed this item meanwhile"))).toBe(true);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: true },
    ]);
  });

  it("2. refuses an item in check when its twin's entry is refused for a missing link", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }, { maker: "Sony", model: "Xperia 1", sourceUrl: "https://example.com/xperia-1" }], pictures: [goodPicture(1)] });
    await addItems(db, [a, b], TODAY);

    const bMissingLink = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }, { maker: "Sony", model: "Xperia 1" }], pictures: [goodPicture(1)] });
    const report = await checkItems(db, [a, bMissingLink], TODAY);
    expect(report.refused.some((r) => r.includes("Apple iPhone 15") && r.includes("Google Pixel 9"))).toBe(true);
    expect(report.refused.some((r) => r.includes("Google Pixel 9") && r.includes("Sony Xperia 1"))).toBe(true);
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
  it("1. refuses only the item at which the database fails during check, whichever question it was, and always gives a report", async () => {
    const file = [
      goodItem({ maker: "Apple", model: "iPhone 15 Pro", pictures: [goodPicture(0)] }),
      goodItem({ maker: "Google", model: "Pixel 9", pictures: [goodPicture(1)] }),
    ];
    await addItems(db, file, TODAY);
    let asked = 0;
    const counting: WritingDb = {
      query: ((text: string, params?: unknown[]) => { asked += 1; return db.query(text, params); }) as WritingDb["query"],
      together: db.together,
    };
    await checkItems(counting, file, TODAY);
    expect(asked).toBeGreaterThan(0);
    for (let failing = 1; failing <= asked; failing++) {
      await db.query("update looks set checked_at = null, twins_checked_at = null");
      await db.query("update versions set checked_at = null");
      await db.query("update prices set checked_at = null");
      let count = 0;
      const flaky: WritingDb = {
        query: ((text: string, params?: unknown[]) => {
          count += 1;
          return count === failing ? Promise.reject(new Error("the connection was lost")) : db.query(text, params);
        }) as WritingDb["query"],
        together: db.together,
      };
      const report = await checkItems(flaky, file, TODAY);
      expect(report.refused.join(" "), `question ${failing}`).toContain("the connection was lost");
      expect(report.checked.length, `question ${failing}`).toBeGreaterThanOrEqual(1);
    }
  });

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

  it("3. keeps B's twins check when adding A with B and a refused new twin C", async () => {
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
    expect(report.refused.some((line) => line.includes("Apple iPhone 15: None of its twins were saved"))).toBe(true);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks where model in ('iPhone 15', 'Pixel 9') order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: false },
    ]);
  });

  it("4. reports every pair of faults together, including an unknown field with a missing twin link", async () => {
    const similar = goodItem({ maker: "Apple", model: "iPhone 15", category: "phone", versions: [], pictures: [goodPicture(9)] });
    const wrongCat = goodItem({ maker: "Samsung", model: "Galaxy S24", category: "tablet", versions: [], pictures: [goodPicture(8)] });
    await addItems(db, [similar, wrongCat], TODAY);

    const faults: [string, Record<string, unknown>, RegExp][] = [
      ["unknown field", { extraField: true }, /Unrecognized key.*extraField/],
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
        expect(text, `${nameA} + ${nameB} (first)`).toMatch(matchA);
        expect(text, `${nameA} + ${nameB} (second)`).toMatch(matchB);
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
      expect(report.refused.some((line) => line.includes("Apple iPhone 15: None of its twins were saved")), tag).toBe(true);
      expect(report.refused.some((line) => line.includes("Google Pixel 9: None of its twins were saved")), tag).toBe(true);
      expect(report.refused.some((line) => line.includes("Google Pixel 9, twin Apple iPhone 15: Its own twins are refused, so this pair is not saved.")), tag).toBe(true);
    }
  });

  it("1b. rolls back the whole group when the group transaction fails in the middle", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }, { maker: "Nokia", model: "3310", sourceUrl: "https://example.com/nokia" }], pictures: [goodPicture(1)] });

    let failed = false;
    const flakyDb: WritingDb = {
      query: db.query,
      together: async (steps) => {
        if (!failed && steps.some(([sql]) => sql.includes("insert into look_twins"))) {
          failed = true;
          // Insert a failing step in the middle of the group transaction so Postgres rolls it back.
          const mid = Math.max(1, Math.floor(steps.length / 2));
          return db.together([...steps.slice(0, mid), ["select 1 / 0 as boom", []], ...steps.slice(mid)]);
        }
        return db.together(steps);
      },
    };
    const report = await addItems(flakyDb, [a, b], TODAY);
    expect(failed).toBe(true);
    expect(await db.query("select * from look_twins")).toEqual([]);
    expect(await db.query("select * from outside_twins")).toEqual([]);
    expect(report.refused.some((line) => line.includes("Apple iPhone 15, twins:"))).toBe(true);
    expect(report.refused.some((line) => line.includes("Google Pixel 9, twins:"))).toBe(true);
  });

  it("2. does not erase a newer check when recovery runs after another run saved and checked the pair", async () => {
    const a = goodItem({ maker: "Apple", model: "iPhone 15", twins: [{ maker: "Google", model: "Pixel 9" }], pictures: [goodPicture(0)] });
    const b = goodItem({ maker: "Google", model: "Pixel 9", twins: [{ maker: "Apple", model: "iPhone 15" }], pictures: [goodPicture(1)] });

    let twinTxFailed = false;
    let recovered = false;
    const race = async () => {
      if (twinTxFailed && !recovered) {
        recovered = true;
        expect((await addItems(db, [a, b], TODAY)).refused).toEqual([]);
        expect((await checkItems(db, [a, b], TODAY)).refused).toEqual([]);
      }
    };
    const racingDb: WritingDb = {
      query: (async (text: string, params?: unknown[]) => {
        // Run the concurrent save+check right before recovery clears twins_checked_at.
        if (twinTxFailed && text.includes("set twins_checked_at = null")) await race();
        return db.query(text, params);
      }) as WritingDb["query"],
      together: async (steps) => {
        if (!twinTxFailed && steps.some(([sql]) => sql.includes("insert into look_twins"))) {
          twinTxFailed = true;
          throw new Error("the connection was lost");
        }
        if (twinTxFailed && steps.some(([sql]) => sql.includes("set twins_checked_at = null"))) await race();
        return db.together(steps);
      },
    };
    const report = await addItems(racingDb, [a, b], TODAY);
    expect(twinTxFailed).toBe(true);
    expect(recovered).toBe(true);
    expect(report.refused.some((line) => line.includes("the connection was lost"))).toBe(true);
    expect(await db.query("select count(*)::int as n from look_twins")).toEqual([{ n: 1 }]);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: true },
    ]);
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
    expect(r3.refused.join("\n")).toMatch(/Unrecognized key.*extra/);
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
    const seen = { questions: 0, db: { query: ((text: string, params?: unknown[]) => { seen.questions += 1; return db.query(text, params); }) as WritingDb["query"], together: db.together } as WritingDb };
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
      "Apple iPhone 15 Pro: This item stands twice in this file (entries 1 and 3).",
      "APPLE iPhone-15 Pro: This item stands twice in this file (entries 1 and 3).",
    ]);
    expect(report.added.every((line) => line.startsWith("Google Pixel 9"))).toBe(true);
    expect(await db.query("select low_cents, checked_at is not null as checked from prices order by id limit 1")).toEqual([{ low_cents: 45_000, checked: true }]);
  });

  it("1. counts an entry with another fault too, and one at which the database fails", async () => {
    const wrong = await addItems(db, [goodItem(), { ...goodItem(), extra: 1 }, goodItem({ category: "house" })], TODAY);
    expect(wrong.refused.filter((line) => line.includes("stands twice in this file (entries 1, 2 and 3)"))).toHaveLength(3);
    let asked = 0;
    const flaky: WritingDb = { query: ((text: string, params?: unknown[]) => (++asked === 1 ? Promise.reject(new Error("the connection was lost")) : db.query(text, params))) as WritingDb["query"], together: db.together };
    expect((await addItems(flaky, [goodItem(), goodItem()], TODAY)).added).toEqual([]);
    expect(await db.query("select model from looks")).toEqual([]);
  });

  it("2. check confirms neither of two entries for one phone, and blames nothing else", async () => {
    await addItems(db, [goodItem({ versions: [p("128 GB"), p("256 GB")] })], TODAY);
    const before = await everything();
    const report = await checkItems(db, [goodItem({ versions: [p("128 GB")] }), goodItem({ versions: [p("256 GB")] })], TODAY);
    expect(report.refused).toEqual(Array(2).fill("Apple iPhone 15 Pro: This item stands twice in this file (entries 1 and 2)."));
    expect(report.checked).toEqual([]);
    expect(await everything()).toEqual(before);
  });

  it("3. a version with invalid details is not a version without details, and asks the database nothing", async () => {
    await addItems(db, [goodItem({ versions: [{ details: {}, prices: [goodPrice()] }] })], TODAY);
    const older = goodPrice({ lowCents: 46_000, pricedOn: "2026-12-01" });
    const wrong = { details: { storage: "bad" }, prices: [older] };
    for (const run of [addItems, checkItems]) {
      const { refused } = await run(db, [goodItem({ versions: [wrong] })], TODAY);
      expect(refused).toEqual([`Apple iPhone 15 Pro: ${NOTHING}`, expect.stringContaining("version 1 of the file: storage must be a capacity")]);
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
    expect(twice).toContain('Unrecognized key: "extra"');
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

  it("1. refuses an item whose twin in the same file has a wrong category, leaving twins and twins_checked_at unchanged", async () => {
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
    expect(report.refused).toContain("Apple iPhone 15: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.");
    expect(report.refused).toContain("Google Pixel 9: Saved under category phone, not tablet.");
    expect(await db.query("select * from look_twins")).toEqual([]);
    expect(await db.query("select model, twins_checked_at is not null as ok from looks order by model collate \"C\"")).toEqual([
      { model: "Pixel 9", ok: true },
      { model: "iPhone 15", ok: true },
    ]);
    expect(await everything()).toEqual(before);
  });

  it("1. refuses through a twin in either direction and through a chain, in add and check", async () => {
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
    expect(addReport.refused).toContain("Google Pixel 9: Its twin Apple iPhone 15 is refused in this file, so this item is not saved either.");
    expect(addReport.refused).toContain("Sony Xperia 1: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.");
    expect(addReport.refreshed).toContain("OnePlus 12, 256 GB, used price");
    expect((await db.query<{ ok: boolean }>("select twins_checked_at is not null as ok from looks where model in ('iPhone 15', 'Pixel 9', 'Xperia 1') order by model collate \"C\"")).map((r) => r.ok)).toEqual([true, true, true]);
    expect(await db.query<{ n: number }>("select count(*)::int as n from look_twins")).toEqual([{ n: 0 }]);

    // check: B (wrong category) names C, C is unchecked in DB with no twins in file -> neither is confirmed.
    await db.query("update looks set checked_at = null, twins_checked_at = null where model in ('Pixel 9', 'Xperia 1')");
    const checkReport = await checkItems(db, [{ ...b, category: "tablet", twins: [{ maker: "Sony", model: "Xperia 1" }] }, { ...c, twins: [] }], TODAY);
    expect(checkReport.refused).toContain("Sony Xperia 1: Its twin Google Pixel 9 is refused in this file, so this item is not saved either.");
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

/**
 * Files made at random, from a table of all faults this tool knows. Each fault says what it touches, so two faults in one
 * entry never hide each other by their nature, and what the report should then say is known exactly.
 */
describe("random files", () => {
  type Obj = Record<string, unknown>;
  type Item = Obj & { category: string; maker: string; model: string; twins: Obj[]; versions: { details: Record<string, string>; prices: Obj[] }[]; pictures: Obj[]; words?: string };
  type Made = {
    label: string; pristine: Item; item: Item; variant: string;
    lines: { part: () => string; reason: RegExp }[];
    named: boolean; early: boolean; late: boolean; badDetails: Set<number>; badShas: Set<number>; faults: string[];
  };
  type Mode = "add" | "check";
  /** `at` is the version or picture that the fault goes into. `touches` are paths: "v0.p0" touches everything inside it. */
  type Fault = {
    name: string; only?: Mode; late?: true; touches: (at: number) => string[];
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
  const copy = <T>(value: T): T => structuredClone(value);
  const HTTPS = "must be an https link to a website";
  const EXTRA = /Unrecognized key: "extra"/;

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
    { name: "different", touches: () => ["different"], fits: (item) => !item.different, put: (item, _, made) => { item.different = [""]; made.lines.push({ part: () => ", different", reason: /Too small: expected string to have >=1 characters/ }); } },

    { name: "no version", touches: () => ["v2.none"], put: (item, _, made) => { const place = (item.versions as unknown[]).push(5); made.lines.push({ part: () => `, version ${place} of the file`, reason: /Invalid input: expected object, received number/ }); } },
    { name: "version field", touches: (at) => [`v${at}.extra`], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { (item.versions[at] as Obj).extra = 1; made.lines.push({ part: () => `, version ${at + 1} of the file`, reason: EXTRA }); } },
    { name: "details", touches: (at) => [`v${at}.details`, "category"], fits: (item, at) => at < item.versions.length, put: (item, at, made) => { item.versions[at]!.details = { nonsense: "x" }; made.badDetails.add(at); made.lines.push({ part: versionOf(made, at), reason: /Unrecognized key: "nonsense"/ }); } },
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
    { name: "older price", only: "add", late: true, touches: (at) => [`v${at}.p0`, `v${at}.details`, "category", "name"], fits: (item, at, saved) => saved && !!item.versions[at]?.prices.length, put: (item, at, made) => {
      Object.assign(price(item, at), { lowCents: 46_000, pricedOn: "2026-12-01" });
      made.lines.push({ part: () => `${versionOf(made, at)()}, ${String(price(item, at).condition)} price`, reason: /An existing price has the same or a newer date with different facts/ });
    } },
    { name: "picture of another item", only: "add", late: true, touches: () => ["pics.other", "name"], put: (item, _, made) => { item.pictures.push(copy(keeper.pictures[0]!)); made.lines.push({ part: () => `, picture ${String(keeper.pictures[0]!.sha256).slice(0, 8)}`, reason: /This picture is already used by another item/ }); } },
    ...([["width", 801], ["fingerprint", unitVector(400)]] as const).map(([name, value]): Fault => ({
      name: `another ${name}`, only: "add", late: true, touches: (at) => [`pics.${at}`, "name"], fits: (item, at, saved) => saved && at < item.pictures.length,
      put: (item, at, made) => { item.pictures[at]![name] = value; made.lines.push({ part: pictureOf(made, at), reason: /Different size or fingerprint for the same picture\. Name it in wrongPictures with check first, then add it again/ }); },
    })),
    { name: "another category", touches: () => ["category", "name", "v0", "v1"], fits: (item, _, saved) => saved && item.category === "phone", put: (item, _, made) => { item.category = "tablet"; made.lines.push({ part: () => "", reason: /Saved under category phone, not tablet/ }); } },
    { name: "similar item", only: "add", late: true, touches: () => ["different", "name"], fits: (item) => !!item.different, put: (item, _, made) => { delete item.different; made.lines.push({ part: () => "", reason: /Similar items already exist: Acme Mouse O/ }); } },
    { ...wordsFault("other words", ["words"], { words: "" }, /Other words are saved for this item, and what is saved never changes/), only: "add", late: true, fits: (_, __, saved) => saved,
      put: (item, _, made) => { item.words = `${labelOf(item)}, red thing`; made.lines.push({ part: () => ", name fingerprint", reason: /Other words are saved for this item, and what is saved never changes/ }); } },
    { ...wordsFault("other numbers", ["words"], { nameFingerprint: unitVector(401) }, /Other numbers are saved for these words, and what is saved never changes/), only: "add", late: true, fits: (_, __, saved) => saved },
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
  const start = (pristine: Item, variant = ""): Made => ({ label: labelOf(pristine), pristine, item: copy(pristine), variant, lines: [], named: true, early: false, late: false, badDetails: new Set(), badShas: new Set(), faults: [] });

  /** What the report has to say, from the faults that were put in and the rules for twins. Also which entries end up saved. */
  function expected(file: Made[], mode: Mode) {
    const names = new Set(file.filter(({ named }) => named).map(({ label }) => label));
    const twinsOf = (made: Made) => (Array.isArray(made.item.twins) ? made.item.twins : []).filter((t): t is Item => !!t && typeof t === "object" && !String(t.maker).includes("@")).map((t) => ({ name: labelOf(t), link: t.sourceUrl })).filter(({ name }) => name.toLowerCase() !== labelOf(made.pristine).toLowerCase());
    const say = (made: Made, name: string, reason: RegExp) => made.lines.push({ part: () => `, twin ${name}`, reason });
    const follow = (among: Made[], bad: Set<string>, isBad: (made: Made) => boolean, mark: (made: Made) => void, reason: RegExp) => {
      const said = new Set<string>();
      for (let more = true; more;) {
        more = false;
        for (const made of among) if (isBad(made) && made.named && !bad.has(made.label)) { bad.add(made.label); more = true; }
        for (const [place, made] of among.entries()) {
          for (const [i, { name }] of twinsOf(made).entries()) {
            if (!bad.has(name) || said.has(`${place} ${i}`)) continue;
            said.add(`${place} ${i}`);
            say(made, name, reason); mark(made); more = true;
          }
        }
      }
    };
    for (const made of file) {
      const same = file.flatMap(({ label, named }, i) => (named && label === made.label ? i + 1 : []));
      if (made.named && same.length > 1) { made.early = true; made.lines.push({ part: () => "", reason: new RegExp(`This item stands twice in this file \\(entries ${same.join(" and ")}\\)`) }); }
      if (mode === "add") for (const { name, link } of twinsOf(made)) if (!link && !names.has(name) && !savedNames.has(name)) { made.early = true; say(made, name, /An outside twin needs a source link/); }
    }
    const refused = (made: Made) => made.early || (mode === "check" && made.late);
    // Undirected twin graph among entries in this file: if either side is refused, the other is refused too, through any chain.
    const inFile = new Set(file.filter(({ named }) => named).map(({ label }) => label));
    const adjacent = new Map<string, Set<string>>();
    const connect = (a: string, b: string) => {
      if (a === b) return;
      if (!adjacent.has(a)) adjacent.set(a, new Set());
      adjacent.get(a)!.add(b);
    };
    for (const made of file) {
      if (!made.named) continue;
      for (const { name } of twinsOf(made)) {
        if (!inFile.has(name)) continue;
        connect(made.label, name);
        connect(name, made.label);
      }
    }
    const badNames = new Set(file.filter((made) => refused(made) && made.named).map(({ label }) => label));
    const told = new Set<string>();
    for (let more = true; more;) {
      more = false;
      for (const [place, made] of file.entries()) {
        if (!made.named) continue;
        for (const other of adjacent.get(made.label) ?? []) {
          const edge = `${place}\0${other}`;
          if (!badNames.has(other) || told.has(edge)) continue;
          told.add(edge);
          made.lines.push({ part: () => "", reason: new RegExp(`Its twin ${other} is refused in this file, so this item is not saved either`) });
          made.early = true;
          badNames.add(made.label);
          more = true;
        }
      }
    }
    const kept = file.filter((made) => !made.early && !made.late);
    const lost = new Set<Made>(); // saved, but not their twins
    const there = new Set([...savedNames, ...kept.map(({ label }) => label)]);
    for (const made of kept) for (const { name, link } of twinsOf(made)) if (!link && !there.has(name)) { lost.add(made); say(made, name, /An outside twin needs a source link/); }
    follow(kept, new Set(), (made) => lost.has(made), (made) => lost.add(made), /Its own twins are refused, so this pair is not saved/);
    for (const made of lost) made.lines.push({ part: () => "", reason: /None of its twins were saved\. Correct what is listed here and run the file again/ });
    return { kept, clean: kept.filter((made) => !lost.has(made)), twinsOf };
  }

  /** Every line has to be made of expected reasons and nothing else, and every expected reason has to be there. */
  function compare(refused: string[], file: Made[], tag: string) {
    const left = refused.filter((line) => !line.endsWith(NOTHING));
    for (const made of file) {
      const label = made.named ? made.label : labelOf(made.item);
      for (const { part, reason } of made.lines) {
        const at = left.findIndex((line) => line.startsWith(`${label}${part()}: `) && reason.test(line.slice(`${label}${part()}: `.length)));
        expect(at, `${tag}\nmissing: ${label}${part()}: ${reason}\nin:\n${refused.join("\n")}`).toBeGreaterThanOrEqual(0);
        const line = left[at]!;
        const prefix = `${label}${part()}: `;
        left[at] = prefix + line.slice(prefix.length).replace(reason, "");
      }
    }
    expect(left.filter((line) => !/: [,. ]*$/.test(line)), `${tag}\nnot put in, in:\n${refused.join("\n")}`).toEqual([]);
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
    return () => db.together(steps);
  }
  /** All that is saved, by the name of the item, without IDs and times. */
  async function rows() {
    const clean = (row: string) => `(to_jsonb(${row}) - '{id,look_id,version_id,picture_id,created_at,checked_at}'::text[])`;
    const found = await db.query<{ name: string; own: Obj; twins: Obj }>(`select l.maker || ' ' || l.model as name,
      jsonb_build_object('look', ${clean("l")} - 'twins_checked_at', 'checked', l.checked_at,
        'versions', (select jsonb_agg(${clean("v")} || jsonb_build_object('checked', v.checked_at is not null) order by v.details_key) from versions v where v.look_id = l.id),
        'prices', (select jsonb_agg(${clean("p")} || jsonb_build_object('version', v.details_key, 'checked', p.checked_at is not null) order by v.details_key, p.condition) from prices p join versions v on v.id = p.version_id where v.look_id = l.id),
        'pictures', (select jsonb_agg(${clean("r")} || jsonb_build_object('numbers', md5(f.numbers::text)) order by r.sha256) from reference_pictures r left join fingerprints_models_1 f on f.picture_id = r.id where r.look_id = l.id),
        'words', (select jsonb_build_array(n.words, md5(n.numbers::text)) from name_fingerprints_models_1 n where n.look_id = l.id)) as own,
      jsonb_build_object('checked', l.twins_checked_at is not null,
        'looks', (select jsonb_agg(o.model order by o.model collate "C") from look_twins t join looks o on o.id = t.look_id + t.twin_id - l.id where l.id in (t.look_id, t.twin_id)),
        'outside', (select jsonb_agg(${clean("o")} order by o.model_key) from outside_twins o where o.look_id = l.id)) as twins
      from looks l`);
    return new Map(found.map(({ name, own, twins }) => [name, { own: { ...own, checked: !!own.checked }, twins }]));
  }

  async function runFiles(mode: Mode, seed: number, count: number, schema: string) {
    const random = seeded(seed);
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
    const work = mode === "add" ? addItems : checkItems;
    expect((await addItems(db, [...savedItems, keeper, mouse], TODAY)).refused).toEqual([]);
    if (mode === "add") expect((await checkItems(db, [...savedItems, keeper, mouse], TODAY)).refused).toEqual([]);
    const reset = await keep(schema);
    const before = await rows();
    const alone = new Map<string, Awaited<ReturnType<typeof rows>>>();
    const used = new Map<string, number>();
    let [clean, wrong] = [0, 0];

    for (let n = 0; n < count; n++) {
      // Twins that need each other stand in one file.
      const groups = mode === "add" ? [savedItems.slice(0, 2), [savedItems[2]!], [savedItems[3]!], newItems.slice(0, 2), [newItems[2]!], [newItems[3]!]] : [savedItems.slice(0, 2), [savedItems[2]!], [savedItems[3]!]];
      const file = groups.filter(() => random() < 0.45).flat().map((item) => {
        const pristine = copy(item);
        const newer = mode === "add" && savedItems.includes(item) && random() < 0.5;
        if (newer) Object.assign(price(pristine, 0), { lowCents: 47_000, pricedOn: "2026-12-24" });
        return start(pristine, newer ? "newer" : "");
      });
      if (file.length === 0) file.push(start(copy(pick(mode === "add" ? newItems.slice(2) : savedItems.slice(2)))));
      const target = pick(file);
      for (const made of file) {
        if (made !== target && random() < 0.6) continue;
        const saved = savedNames.has(made.label);
        const taken: string[] = [];
        // Half of the entries get all their faults in one place, such as one price, where faults hide each other most.
        const together = random() < 0.5;
        let kind = "";
        let at = Math.floor(random() * 2);
        for (let wanted = 1 + Math.floor(random() * 3), tries = 0; wanted > 0 && tries < 60; tries++) {
          if (!together) at = Math.floor(random() * 2);
          const possible = faults.filter(({ name, only, fits, touches }) => name.startsWith(kind) && (only ?? mode) === mode && (fits?.(made.pristine, at, saved) ?? true) && !collide(touches(at), taken));
          if (possible.length === 0) continue;
          // Every file begins with the fault that was used least, so all of them get their turn.
          const fault = made === target && !kind ? possible.reduce((least, next) => ((used.get(next.name) ?? 0) < (used.get(least.name) ?? 0) ? next : least)) : pick(possible);
          const touches = fault.touches(at);
          fault.put(made.item, at, made);
          if (fault.late) made.late = true;
          else if (made.lines.length > 0) made.early = true;
          taken.push(...touches);
          made.faults.push(fault.name);
          if (together) kind = fault.name.split(" ")[0]!;
          used.set(fault.name, (used.get(fault.name) ?? 0) + 1);
          wanted -= 1;
        }
      }
      if (random() < 0.1 && target.named) file.push(start(copy(target.pristine), target.variant)); // the same item twice
      file.sort(() => random() - 0.5);

      const { clean: right, kept, twinsOf } = expected(file, mode);
      const tag = `${mode} file ${n}: ${file.map(({ label, faults }) => `${label} [${faults.join("; ")}]`).join(" | ")}`;
      await reset();
      const items = file.map(({ item }) => item);
      const report = await work(db, items, TODAY);
      compare(report.refused, file, tag);
      const after = await rows();
      for (const made of file) {
        if (kept.includes(made) || !made.named) continue;
        wrong += 1;
        expect(after.get(made.label)?.own, `${tag}\n${made.label} was refused and changed`).toEqual(before.get(made.label)?.own);
      }
      expect(after.size, tag).toBe(new Set([...before.keys(), ...kept.map(({ label }) => label)]).size);
      const groupsKept: Made[][] = [];
      for (const made of right) {
        // Whoever names it or is named by it belongs to it. Without them it would have other twins.
        const near = groupsKept.filter((group) => group.some((other) => twinsOf(other).some(({ name }) => name === made.label) || twinsOf(made).some(({ name }) => name === other.label)));
        groupsKept.push([made, ...near.flat()]);
        for (const group of near) groupsKept.splice(groupsKept.indexOf(group), 1);
      }
      if (groupsKept.length === 0) continue; // the second run is about the entries without a fault
      const second = await work(db, items, TODAY);
      for (const group of groupsKept) {
        const key = group.map(({ label, variant }) => `${label} ${variant}`).sort().join();
        if (!alone.has(key)) {
          await reset();
          expect((await work(db, group.map(({ pristine }) => pristine), TODAY)).refused, key).toEqual([]);
          alone.set(key, await rows());
        }
        for (const { label } of group) {
          clean += 1;
          expect(after.get(label), `${tag}\n${label} is not as if it were alone`).toEqual(alone.get(key)!.get(label));
          const about = (lines: string[]) => lines.filter((line) => line.startsWith(`${label},`) || line === label);
          expect(about([...second.added, ...second.refreshed, ...second.checked, ...second.refused]), `${tag}\nsecond run of ${label}`).toEqual([]);
          expect(about(second.unchanged).sort(), tag).toEqual(about([...report.added, ...report.refreshed, ...report.checked, ...report.unchanged]).sort());
        }
      }
    }
    return { clean, wrong, unused: faults.filter(({ name, only }) => (!only || only === mode) && !used.has(name)).map(({ name }) => name) };
  }

  it("add says exactly what is wrong, and saves the rest as if it were alone in the file", async () => {
    const { clean, wrong, unused } = await runFiles("add", 14, 300, "kept_add");
    expect(unused).toEqual([]);
    expect(clean).toBeGreaterThan(100);
    expect(wrong).toBeGreaterThan(300);
  }, 20_000);

  it("check says exactly what is wrong, and confirms the rest as if it were alone in the file", async () => {
    const { clean, wrong, unused } = await runFiles("check", 15, 200, "kept_check");
    expect(unused).toEqual([]);
    expect(clean).toBeGreaterThan(50);
    expect(wrong).toBeGreaterThan(200);
  }, 20_000);
});
