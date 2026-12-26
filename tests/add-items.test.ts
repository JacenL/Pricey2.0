import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addItems, checkItems, formatReport } from "@/catalogue/add";
import type { WritingDb } from "@/db/client";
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

let db: WritingDb;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  await db.query("truncate looks, look_twins cascade");
});

describe("addItems", () => {
  it("adds a good item with version, price, picture and fingerprint", async () => {
    const report = await addItems(db, [goodItem()], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.added).toEqual(
      expect.arrayContaining([
        "Apple iPhone 15 Pro",
        "Apple iPhone 15 Pro, 256 GB",
        "Apple iPhone 15 Pro, 256 GB, used price",
        "Apple iPhone 15 Pro, picture",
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

  it("refuses only each bad part (version, price, twin, picture) and saves the rest", async () => {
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
    expect(report.refused.some((r) => r.includes("version") && r.includes("memory"))).toBe(true);
    expect(report.refused.some((r) => r.includes("price") && r.includes("pricedOn") && r.includes("future"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("url") && r.includes("https"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("fingerprint"))).toBe(true);
    expect(report.refused.some((r) => r.includes("Galaxy S24 Ultra") && r.includes("source link"))).toBe(true);
    expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from prices")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 1 }]);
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
        "Apple iPhone 15 Pro, picture",
      ]),
    );
  });

  it("replaces a price when a newer date arrives (unchecked) and refuses an older or same-date different price", async () => {
    await addItems(db, [goodItem()], TODAY);
    await checkItems(db, [goodItem()], TODAY);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);

    // Older date with different amount -> refused
    const older = await addItems(
      db,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 40_000, pricedOn: "2026-12-19" })] }] })],
      TODAY,
    );
    expect(older.refused).toHaveLength(1);
    expect(older.refused[0]).toContain("used price");
    expect(older.refused[0]).toContain("same or a newer date");
    expect(older.refreshed).toEqual([]);

    // Same date with different amount -> refused
    const same = await addItems(
      db,
      [goodItem({ versions: [{ details: { storage: "256 GB" }, prices: [goodPrice({ lowCents: 40_000, pricedOn: "2026-12-20" })] }] })],
      TODAY,
    );
    expect(same.refused).toHaveLength(1);
    expect(same.refused[0]).toContain("used price");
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

  it("saves twins in the same file with smaller ID first, and outside twins only with a link", async () => {
    const a = goodItem({
      maker: "Apple",
      model: "iPhone 15 Pro",
      twins: [
        { maker: "Apple", model: "iPhone 14 Pro" },
        { maker: "Samsung", model: "Galaxy S24", sourceUrl: "https://example.com/s24" },
        { maker: "Google", model: "Pixel 8 Pro" }, // missing sourceUrl -> refused
      ],
      pictures: [goodPicture(0)],
    });
    const b = goodItem({
      maker: "Apple",
      model: "iPhone 14 Pro",
      twins: [{ maker: "Apple", model: "iPhone 15 Pro" }],
      pictures: [goodPicture(1)],
    });
    const report = await addItems(db, [a, b], TODAY);
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toContain("Pixel 8 Pro");
    expect(report.refused[0]).toContain("source link");
    expect(await db.query("select count(*)::int as n from look_twins where look_id < twin_id")).toEqual([{ n: 1 }]);
    expect(await db.query("select maker, model from outside_twins")).toEqual([{ maker: "Samsung", model: "Galaxy S24" }]);
  });

  it("refuses duplicate version, price or picture within the same item and saves the rest", async () => {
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
    expect(report.refused).toHaveLength(3);
    expect(report.refused.some((r) => r.includes("used price") && r.includes("twice"))).toBe(true);
    expect(report.refused.some((r) => r.includes("256 GB") && r.includes("twice"))).toBe(true);
    expect(report.refused.some((r) => r.includes("picture") && r.includes("twice"))).toBe(true);
    expect(await db.query("select count(*)::int as n from versions")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from prices")).toEqual([{ n: 1 }]);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 1 }]);
  });

  it("clears the look check when a new picture is added to a checked item", async () => {
    await addItems(db, [goodItem()], TODAY);
    await checkItems(db, [goodItem()], TODAY);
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
    await addItems(db, [goodItem()], TODAY);
    const report = await checkItems(db, [goodItem()], TODAY);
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
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toContain("used price");
    expect(report.refused[0]).toContain("different facts");
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 0 }]);
    expect(await db.query("select twins_checked_at from looks")).toEqual([{ twins_checked_at: null }]);

    // Mismatched twins array
    const mismatch = await checkItems(db, [goodItem({ twins: [] })], TODAY);
    expect(mismatch.refused).toHaveLength(1);
    expect(mismatch.refused[0]).toContain("twins check");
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
    await addItems(db, [goodItem({ pictures: [pic0, pic1] })], TODAY);

    const report = await checkItems(db, [goodItem({ pictures: [pic0], wrongPictures: [pic1.sha256] })], TODAY);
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
    expect(missing.refused).toHaveLength(1);
    expect(missing.refused[0]).toContain(unknownSha.slice(0, 8));
    expect(missing.refused[0]).toContain("not saved");

    const overlap = await checkItems(db, [goodItem({ pictures: [pic0], wrongPictures: [pic0.sha256] })], TODAY);
    expect(overlap.removed).toEqual([]);
    expect(overlap.refused).toHaveLength(1);
    expect(overlap.refused[0]).toContain(pic0.sha256.slice(0, 8));
    expect(overlap.refused[0]).toContain("both pictures and wrongPictures");
    expect(await db.query("select sha256 from reference_pictures")).toEqual([{ sha256: pic0.sha256 }]);
  });

  it("refreshes and checks a price on an already-checked look without pictures in the file", async () => {
    await addItems(db, [goodItem()], TODAY);
    await checkItems(db, [goodItem()], TODAY);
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
    expect(checkReport.refused.some((r) => r.includes("picture"))).toBe(true);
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
    expect(addReport.refused).toEqual([]);
    expect(await db.query("select checked_at, twins_checked_at from looks")).toEqual([
      { checked_at: null, twins_checked_at: null },
    ]);
  });

  it("2. refuses to check the look when any picture is refused or contradictory, while checking valid versions/prices", async () => {
    const pic0 = goodPicture(0);
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);

    const badPicReport = await checkItems(
      db,
      [goodItem({ pictures: [pic0, goodPicture(1, { url: "http://example.com/bad.jpg" })] })],
      TODAY,
    );
    expect(badPicReport.refused.some((r) => r.includes("picture"))).toBe(true);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);
    expect(await db.query("select checked_at is not null as ok from versions")).toEqual([{ ok: true }]);
    expect(await db.query("select checked_at is not null as ok from prices")).toEqual([{ ok: true }]);

    const contraReport = await checkItems(
      db,
      [goodItem({ pictures: [pic0], wrongPictures: [pic0.sha256] })],
      TODAY,
    );
    expect(contraReport.refused.some((r) => r.includes("both pictures and wrongPictures"))).toBe(true);
    expect(await db.query("select checked_at from looks")).toEqual([{ checked_at: null }]);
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
    expect(report.refused).toHaveLength(2);
    expect(report.refused.some((r) => r.includes("width"))).toBe(true);
    expect(report.refused.some((r) => r.includes("height"))).toBe(true);
    expect(await db.query("select count(*)::int as n from reference_pictures")).toEqual([{ n: 1 }]);
  });

  it("7. refreshes a picture with a new link and credit and clears the look check", async () => {
    const pic0 = goodPicture(0, { url: "https://example.com/old.jpg", credit: "Old Credit" });
    await addItems(db, [goodItem({ pictures: [pic0] })], TODAY);
    await checkItems(db, [goodItem({ pictures: [pic0] })], TODAY);
    expect(await db.query("select count(*)::int as n from known_looks")).toEqual([{ n: 1 }]);

    const updatedPic = goodPicture(0, { url: "https://example.com/new.jpg", credit: "New Credit" });
    const report = await addItems(db, [goodItem({ pictures: [updatedPic] })], TODAY);
    expect(report.refused).toEqual([]);
    expect(report.refreshed).toContain("Apple iPhone 15 Pro, picture");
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
