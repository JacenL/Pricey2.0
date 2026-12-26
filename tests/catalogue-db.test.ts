import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { categoryNames, webLink } from "@/catalogue/types";
import type { Db } from "@/db/client";
import { fingerprint, testDb } from "./test-db";

let db: Db;
const link = "https://example.com/item";
beforeAll(async () => { db = await testDb(); });
beforeEach(async () => { await db.query("truncate looks, look_twins cascade"); });

const one = async (text: string, params?: unknown[]) => (await db.query<{ id: number }>(text, params))[0]!.id;
const addLook = (maker: string, model: string, category = "phone") =>
  one("insert into looks (category, maker, model, checked_at) values ($1, $2, $3, now()) returning id", [category, maker, model]);
const addVersion = (look: number, details: unknown = {}) =>
  one("insert into versions (look_id, details, checked_at) values ($1, $2, now()) returning id", [look, details]);
const goodPrice = {
  condition: "used", low_cents: 10_000, high_cents: 14_000, basis: "listings", evidence_count: 5, source_url: link,
  source_name: "Example", more_source_urls: [] as string[], provider: "web", priced_on: "2026-12-25", checked_at: "2026-12-25",
};
const addPrice = (version: number, change: Record<string, unknown> = {}) => {
  const price = { version_id: version, ...goodPrice, ...change };
  const names = Object.keys(price);
  return one(`insert into prices (${names.join()}) values (${names.map((_, i) => `$${i + 1}`).join()}) returning id`, Object.values(price));
};
let pictures = 0;
const addPicture = (look: number, sha256 = (++pictures).toString(16).padStart(64, "0")) =>
  one("insert into reference_pictures (look_id, url, sha256, width, height) values ($1, $2, $3, 500, 400) returning id", [look, link, sha256]);
const addFingerprint = (picture: number, numbers = fingerprint(0)) =>
  db.query("insert into fingerprints_models_1 (picture_id, numbers) values ($1, $2)", [picture, numbers]);
const addKnown = async (model: string) => {
  const look = await addLook("Acme", model);
  await addPrice(await addVersion(look));
  await addFingerprint(await addPicture(look));
  await db.query("insert into name_fingerprints_models_1 values ($1, $2, $3)", [look, model, fingerprint(1)]);
  return look;
};
const known = async () => Object.fromEntries((await db.query<{ model: string; twins: string }>("select model, twins from known_looks")).map((row) => [row.model, row.twins]));

describe("names", () => {
  const key = async (name: string) => (await db.query<{ key: string }>("select name_key($1) as key", [name]))[0]!.key;

  it.each([["WH-1000XM5", "wh1000 xm5"], ["WH-1000XM5", "WH - 1000XM5"], ["WH-1000XM5", "WH -1000XM5"], ["WH-1000XM5", "WH- 1000XM5"], ["M4-Pro", "M4- Pro"], ["F-150", "F- 150"], ["Citroën C3", "Citroen C3"], ["MX Master™ 3S", "MX Master 3S"], ["iPhone SE (3rd generation)", "iPhone SE 3rd generation"], ["Dr. Martens", "Dr Martens"], ["No. 5", "No.5"], ["Model O-", "Model O -"], ["Levi's", "LEVI’S"], ["Air  Max 90", "air max 90"], ["Mavic Mini", "Mavic‑Mini"], ["Ｇ Pro", "G Pro"]])("treats %j and %j as the same", async (a, b) => {
    expect(await key(a)).toBe(await key(b));
  });

  it.each([["Galaxy S24", "Galaxy S24+"], ["Model O", "Model O-"], ["Model O Wireless", "Model O- Wireless"], ["Series 1 2", "Series 12"], ["Quest 2.5", "Quest 25"], ["Model O-", "Model O Wireless"], ["Galaxy S24+", "Galaxy S24 5G"], ["13 (2023)", "132023"], ["911 GT3", "911 GT3 RS"]])("keeps %j and %j apart", async (a, b) => {
    expect(await key(a)).not.toBe(await key(b));
  });

  it("does not save the same look twice under another spelling", async () => {
    await addLook("Sony", "WH-1000XM5", "headphones");
    await expect(addLook("SONY", "WH1000 XM5", "headphones")).rejects.toThrow("unique");
  });

  it.each(["", "  ", "\u3000"])("refuses the empty name %j", async (name) => {
    await expect(addLook("Acme", name)).rejects.toThrow("check");
  });

  it("knows the same categories as the app", async () => {
    for (const category of categoryNames) await addLook("Acme", `Thing ${category}`, category);
    await expect(addLook("Acme", "House", "house")).rejects.toThrow("check");
  });
});

describe("versions", () => {
  it("does not save one version twice, whatever the spelling or order", async () => {
    const look = await addLook("Acme", "One");
    await addVersion(look, { chip: "M4 Pro", storage: "512 GB" });
    await expect(addVersion(look, { storage: "512GB", chip: "m4 pro" })).rejects.toThrow("unique");
    await addVersion(look, { chip: "M4 Pro", storage: "1 TB" });
    await addVersion(look);
    await expect(addVersion(look)).rejects.toThrow("unique");
  });

  it("does not mistake what is inside a value for another field", async () => {
    const look = await addLook("Acme", "One");
    for (const details of [{ chip: "M4;memory=16 GB" }, { chip: 'M4", "memory": "16 GB' }, { chip: "M4", memory: "16 GB" }]) await addVersion(look, details);
  });

  it("keeps email and web addresses out of every name (S5.5)", async () => {
    const look = await addLook("Acme", "One");
    for (const bad of ["demo@example.invalid", "demo＠example.invalid", "see https://example.com", "WWW.example.com"]) {
      await expect(addLook(bad, "Two")).rejects.toThrow("check");
      await expect(addLook("Acme", bad)).rejects.toThrow("check");
      await expect(addVersion(look, { chip: bad })).rejects.toThrow("check");
      await expect(db.query("insert into outside_twins (look_id, name, source_url) values ($1, $2, $3)", [look, bad, link])).rejects.toThrow("check");
    }
  });

  it.each([[["256 GB"]], ["256 GB"], [{ storage: 256 }], [{ storage: ["256 GB"] }], [{ storage: null }]])("refuses the details %j", async (details) => {
    const look = await addLook("Acme", "One");
    await expect(db.query("insert into versions (look_id, details) values ($1, $2::text::jsonb)", [look, JSON.stringify(details)])).rejects.toThrow();
  });
});

describe("prices (S5.2)", () => {
  it("saves a used price, a new price and one from two guides", async () => {
    const look = await addLook("Acme", "One");
    const version = await addVersion(look);
    await addPrice(version);
    await addPrice(version, { condition: "new", basis: "retail", evidence_count: 1 });
    await addPrice(await addVersion(look, { storage: "1 TB" }), { basis: "guides", evidence_count: 2, high_cents: 12_000, more_source_urls: ["https://guide.example.org/"] });
    await expect(addPrice(version)).rejects.toThrow("unique");
  });

  it.each([
    ["no source", { source_url: null }], ["an http source", { source_url: "http://example.com/a" }], ["no source name", { source_name: " " }],
    ["no date", { priced_on: null }], ["no condition", { condition: null }], ["an unknown condition", { condition: "refurbished" }],
    ["a price of nothing", { low_cents: 0 }], ["a range the wrong way round", { low_cents: 20_000 }],
    ["four sellers", { evidence_count: 4 }], ["one guide", { basis: "guides", evidence_count: 1 }],
    ["two guides with one link", { basis: "guides", evidence_count: 2, high_cents: 12_000 }], ["guides more than 20% apart", { basis: "guides", evidence_count: 2, high_cents: 12_001, more_source_urls: [link] }], ["a used price from a shop", { basis: "retail" }],
    ["a new price from listings", { condition: "new" }], ["a bad second link", { more_source_urls: [link, "ftp://example.com"] }],
    ["an empty second link", { more_source_urls: [null] }], ["an unknown provider", { provider: "ebay" }],
  ])("refuses %s", async (_, change) => {
    const version = await addVersion(await addLook("Acme", "One"));
    await expect(addPrice(version, change)).rejects.toThrow(/violates (check|not-null) constraint/);
  });
});

describe("links", () => {
  it.each([
    "https://example.com", "https://www.example.com/a?b=c#d", "https://xn--e1afmkfd.xn--p1ai/", "https://example.com?x=1", "https://пример.рф/a b",
    "http://example.com/", "https://1.2.3.4/", "https://localhost/", "https://user:pw@example.com/", "https://example.com:8443/", "https://[::1]/",
    "https://example.com./", "https://a_b.example.com/", "https://-a.example.com/", "javascript:alert(1)", "", `https://example.com/${"a".repeat(2000)}`,
  ])("the app and the database agree on %j", async (url) => {
    const app = webLink.safeParse(url);
    const [row] = await db.query<{ ok: boolean }>("select is_web_link($1) as ok", [app.success ? app.data : url]);
    expect(row!.ok).toBe(app.success);
  });
});

describe("known items and near twins", () => {
  it("counts a look as known only when its name, version, price and fingerprint are all there", async () => {
    const look = await addKnown("One");
    expect(await known()).toEqual({ One: "unknown" });
    for (const [breakIt, repair] of [
      ["update looks set checked_at = null", "update looks set checked_at = now()"],
      ["update versions set checked_at = null", "update versions set checked_at = now()"],
      ["update prices set checked_at = null", "update prices set checked_at = now()"],
    ] as const) {
      await db.query(breakIt);
      expect(await known()).toEqual({});
      await db.query(repair);
      expect(await known()).toEqual({ One: "unknown" });
    }
    await db.query("delete from fingerprints_models_1");
    expect(await known()).toEqual({});
    await addFingerprint(await addPicture(look));
    expect(await known()).toEqual({ One: "unknown" });
    await db.query("delete from name_fingerprints_models_1");
    expect(await known()).toEqual({});
    await db.query("insert into name_fingerprints_models_1 values ($1, 'One', $2)", [look, fingerprint(1)]);
    await db.query("delete from prices");
    expect(await known()).toEqual({});
  });

  it("says a look has no twin only after someone checked", async () => {
    await addKnown("One");
    await db.query("update looks set twins_checked_at = now()");
    expect(await known()).toEqual({ One: "none" });
  });

  it("marks both looks of a pair, and a twin we have no entry for", async () => {
    const [a, b, c] = [await addKnown("One"), await addKnown("Two"), await addKnown("Three")];
    await addKnown("Four");
    await db.query("update looks set twins_checked_at = now()");
    await db.query("insert into look_twins (look_id, twin_id) values ($1, $2)", [a, b]);
    await db.query("insert into outside_twins (look_id, name, source_url) values ($1, 'Acme Three Mini', $2)", [c, link]);
    expect(await known()).toEqual({ One: "present", Two: "present", Three: "present", Four: "none" });
    await expect(db.query("insert into look_twins (look_id, twin_id) values ($1, $2)", [b, a])).rejects.toThrow("check");
    await expect(db.query("insert into look_twins (look_id, twin_id) values ($1, $1)", [a])).rejects.toThrow("check");
  });

  it("does not let a twin disappear, which would make the other look seem safe", async () => {
    const [a, b] = [await addKnown("One"), await addKnown("Two")];
    await db.query("insert into look_twins (look_id, twin_id) values ($1, $2)", [a, b]);
    await expect(db.query("delete from looks where id = $1", [b])).rejects.toThrow("look_twins");
  });
});

describe("fingerprints", () => {
  it("refuses fingerprints of the wrong size or length, and one picture for two looks", async () => {
    const [a, b] = [await addLook("Acme", "One"), await addLook("Acme", "Two")];
    const picture = await addPicture(a, "a".repeat(64));
    await expect(addFingerprint(picture, "[1,0,0]")).rejects.toThrow("512");
    await expect(addFingerprint(picture, fingerprint(600))).rejects.toThrow("check");
    await expect(addPicture(b, "a".repeat(64))).rejects.toThrow("unique");
    await expect(addPicture(b, "A".repeat(64))).rejects.toThrow("check");
  });

  it("go with the look", async () => {
    await addKnown("One");
    await db.query("delete from looks");
    expect(await db.query("select (select count(*)::int from prices) as prices, (select count(*)::int from fingerprints_models_1) as fingerprints")).toEqual([{ prices: 0, fingerprints: 0 }]);
  });
});
