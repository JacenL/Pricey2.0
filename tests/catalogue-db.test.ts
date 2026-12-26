import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { storedFingerprint } from "@/catalogue/fingerprint";
import { categoryNames, lookInput, webLink } from "@/catalogue/types";
import { neonDb, type Db } from "@/db/client";
import reference from "@/phone-check/reference.json";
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
const addKnown = async (model: string, maker = "Acme") => {
  const look = await addLook(maker, model);
  await addPrice(await addVersion(look));
  await addFingerprint(await addPicture(look));
  await db.query("insert into name_fingerprints_models_1 values ($1, $2, $3)", [look, model, fingerprint(1)]);
  return look;
};
const addOutsideTwin = (look: number, maker: string, model: string) =>
  db.query("insert into outside_twins (look_id, maker, model, source_url) values ($1, $2, $3, $4)", [look, maker, model, link]);
const known = async () => Object.fromEntries((await db.query<{ model: string; twins: string }>("select model, twins from known_looks")).map((row) => [row.model, row.twins]));

describe("names", () => {
  const key = async (name: string) => (await db.query<{ key: string }>("select name_key($1) as key", [name]))[0]!.key;

  it.each([["WH-1000XM5", "wh1000 xm5"], ["WH-1000XM5", "WH 1000-XM5"], ["M4-Pro", "M4 Pro"], ["F-150", "F 150"], ["Model O -", "Model O-"], ["Model O - Wireless", "Model O- Wireless"], ["Citroën C3", "Citroen C3"], ["MX Master™ 3S", "MX Master 3S"], ["iPhone SE (3rd generation)", "iPhone SE 3rd generation"], ["Dr. Martens", "Dr Martens"], ["No. 5", "No.5"], ["Model O-", "Model O -"], ["Levi's", "LEVI’S"], ["Air  Max 90", "air max 90"], ["Mavic Mini", "Mavic‑Mini"], ["Ｇ Pro", "G Pro"], ["Air Force 1 '07", "Air Force 1'07"], ["Air Force 1 ’07", "Air Force 1 07"], ["Sony α7 IV", "SONY a7 IV"], ["Søren Æ1", "Soren AE1"], ["Weiß 2", "WEISS 2"]])("treats %j and %j as the same", async (a, b) => {
    expect(await key(a)).toBe(await key(b));
  });

  it.each([["Galaxy S24", "Galaxy S24+"], ["Model O", "Model O-"], ["Model O Wireless", "Model O- Wireless"], ["Series 1 2", "Series 12"], ["Quest 2.5", "Quest 25"], ["Model O-", "Model O Wireless"], ["Galaxy S24+", "Galaxy S24 5G"], ["13 (2023)", "132023"], ["911 GT3", "911 GT3 RS"], ["Air Force 1 '07", "Air Force 107"]])("keeps %j and %j apart", async (a, b) => {
    expect(await key(a)).not.toBe(await key(b));
  });

  it.each(["ΑΤΛΑΣ", "ατλας", "Аcme", "ΜacBook", "無印良品", "7 段", "Сокол", "Acme\u200b", "\u0131Pod"])("refuses %j, because letters of other alphabets can hide a look-alike", async (name) => {
    const look = await addLook("Acme", "One");
    await expect(addLook(name, "Two")).rejects.toThrow("check");
    await expect(addLook("Acme", name)).rejects.toThrow("check");
    await expect(addVersion(look, { chip: name })).rejects.toThrow("check");
    await expect(addOutsideTwin(look, name, "Two")).rejects.toThrow("check");
    await expect(addOutsideTwin(look, "Acme", name)).rejects.toThrow("check");
  });

  it.each(["2nd generation", "(2nd generation)", "4K", "Wireless", "1000XM5", "2.4 GHz", "2023", "3", "V2", "X-T5"])("keeps a hyphen with a space beside it before %j, and shows the other name as similar", async (end) => {
    for (const start of ["Model O", "Model 3", "WH"]) {
      const plain = await addLook("Acme", `${start} ${end}`);
      for (const [i, hyphen] of ["- ", " - ", " -"].entries()) {
        const name = `${start}${hyphen}${end}`;
        expect(await key(name), name).not.toBe(await key(`${start} ${end}`));
        expect(await db.query("select look_id from similar_looks('Acme', $1)", [name]), name).toContainEqual({ look_id: plain });
        if (i === 0) await addLook("Acme", name);
      }
    }
  });

  it.each([["Model O (2nd generation)", "Model O-(2nd generation)"], ["Model O (2nd generation)", "(Model O)-2nd generation"], ["WH-1000XM5", "WH-(1000XM5)"], ["WH-1000XM5", "(WH)-1000XM5"]])("counts a bracket as a space: beside it, the hyphen makes %j and %j two names, shown as similar", async (plain, other) => {
    expect(await key(other)).not.toBe(await key(plain));
    const look = await addLook("Acme", plain);
    expect(await db.query("select look_id from similar_looks('Acme', $1)", [other])).toEqual([{ look_id: look }]);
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
      await expect(addOutsideTwin(look, "Acme", bad)).rejects.toThrow("check");
      await expect(addOutsideTwin(look, bad, "Two")).rejects.toThrow("check");
    }
  });

  it.each([[["256 GB"]], ["256 GB"], [{ storage: 256 }], [{ storage: ["256 GB"] }], [{ storage: null }], [{ storage: "" }], [{ storage: "-" }], [{ storage: " " }], [{ "": "256 GB" }], [{ storage: "256 GB", chip: "+" }]])("refuses the details %j", async (details) => {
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

it.each(["https://xn--0.example.org/", "https://xn--e1afmkfd.xn--p1ai/", "https://пример.рф/", "https://shop.XN--e1afmkfd.com/", "https://bücher.example.com/"])("refuses %j, whose name is written with other letters than you see", async (url) => {
  expect(webLink.safeParse(url).success).toBe(false);
  for (const written of [url, URL.canParse(url) ? new URL(url).href : url]) expect(await db.query("select is_web_link($1) as ok", [written])).toEqual([{ ok: false }]);
});

it("keeps every list of links in one plain form, so a checked one cannot shift", async () => {
  await addPrice(await addVersion(await addLook("Acme", "One")), { basis: "guides", evidence_count: 2, high_cents: 12_000, more_source_urls: ["https://example.org/"] });
  for (const list of ["[0:0]={https://example.org/}", "{{https://example.org/}}"]) {
    await expect(db.query("update prices set more_source_urls = $1::text::text[]", [list]), list).rejects.toThrow("check");
  }
  expect(await db.query("select more_source_urls[1] as first from prices")).toEqual([{ first: "https://example.org/" }]);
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
    await addOutsideTwin(c, "Acme", "Three Mini");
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

describe("round three database boundaries", () => {
  it("preserves an ambiguous hyphen, also in a split model code", async () => {
    const keys = await db.query<{ plain: string; spaced: string; suffix: string; code: string; split: string }>("select name_key('Model O Wireless') as plain, name_key('Model O - Wireless') as spaced, name_key('Model O- Wireless') as suffix, name_key('X-T5') as code, name_key('X- T5') as split");
    expect(keys[0]!.spaced).not.toBe(keys[0]!.plain);
    expect(keys[0]!.suffix).not.toBe(keys[0]!.plain);
    expect(keys[0]!.split).not.toBe(keys[0]!.code);
  });

  it("requires the Auto.dev provider for every link on inserts and updates", async () => {
    const version = await addVersion(await addLook("Acme", "One"));
    for (const url of ["https://auto.dev/", "https://AUTO.DEV/cars", "https://api.auto.dev/cars"]) {
      await expect(addPrice(version, { source_url: url })).rejects.toThrow("check");
      await expect(addPrice(version, { more_source_urls: [link, url] })).rejects.toThrow("check");
    }
    await addPrice(version, { source_url: "https://auto.dev/", provider: "auto.dev" });
    await expect(db.query("update prices set provider = 'web'")).rejects.toThrow("check");
    await db.query("delete from prices where provider = 'auto.dev'");
    expect(await db.query("select id from prices")).toEqual([]);
    await addPrice(version);
    await expect(db.query("update prices set more_source_urls = array['https://auto.dev/']")).rejects.toThrow("check");
  });

  it("bounds dates to finite dates from 2000 through 9999", async () => {
    const version = await addVersion(await addLook("Acme", "One"));
    for (const priced_on of ["0001-01-01", "1999-12-31", "infinity", "-infinity", "10000-01-01"]) {
      await expect(addPrice(version, { priced_on })).rejects.toThrow("check");
    }
    await addPrice(version, { priced_on: "2000-01-01" });
  });
});

it("keeps a hyphen that ends a part of the name, also before brackets or a small number", async () => {
  for (const [plain, suffix] of [["Model O (2023)", "Model O- (2023)"], ["Model O 2", "Model O- 2"], ["Model O (2023)", "Model O- 2023"], ["Model O 2023", "Model O (2023)-"], ["Model O (Wireless)", "Model O- (Wireless)"], ["Model O", "Model O-"], ["Model 3 (2023)", "Model 3- (2023)"], ["Model 3 2023", "Model 3 - 2023"], ["Model 3 2023", "Model 3 -2023"], ["Model 3 2", "Model 3 - 2"], ["Model O, 2023", "Model O-, 2023"]]) {
    expect(await db.query("select name_key($1) = name_key($2) as same", [plain, suffix]), suffix).toEqual([{ same: false }]);
  }
  expect(await db.query("select name_key('Model O- (Wireless)') = name_key('Model O- Wireless') as same")).toEqual([{ same: true }]);
});

it("lists names that differ only in a hyphen between digits", async () => {
  const look = await addLook("Acme", "910-005620");
  expect(await db.query("select look_id from similar_looks('Acme', '910005620')")).toEqual([{ look_id: look }]);
});

it("stores a fingerprint as the phone makes it, once it has length 1", async () => {
  const picture = await addPicture(await addLook("Acme", "One"));
  await addFingerprint(picture, storedFingerprint(reference.fingerprint));
  await expect(db.query("update fingerprints_models_1 set numbers = $1", [`[${reference.fingerprint.join()}]`])).rejects.toThrow("check");
  expect(await db.query("select vector_norm(numbers)::numeric(4, 3)::text as length from fingerprints_models_1")).toEqual([{ length: "1.000" }]);
});

it("reads every kind of value in our tables the same way from Neon as from the tests' database, alone and in a list", async () => {
  const samples: Record<string, string> = {
    bigint: "9007199254740991", integer: "7", date: "2026-12-25", "timestamp with time zone": "2026-12-25 20:00:00.123+00", uuid: "00000000-0000-4000-8000-000000000001",
    text: 'a "b", {c} \\ NULL', "text[]": '{a,"b,c",NULL,"NULL"}', jsonb: '{"a": [1, null, "x"]}', vector: "[1,0.5]", bytea: "\\x00ff10", // and what functions give back:
    boolean: "true", numeric: "0.50", real: "0.5",
  };
  const kinds = await db.query<{ type: string }>(`select distinct a.atttypid::regtype::text as type from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped`);
  expect(Object.keys(samples)).toEqual(expect.arrayContaining(kinds.map(({ type }) => type)));
  // A list of fingerprints is never read, and a list of lists is the same as "text[]".
  const values = Object.entries(samples).flatMap(([type, sample]) => {
    const value = `'${sample}'::${type}`;
    return [value, `null::${type}`, ...(type === "vector" || type === "text[]" ? [] : [`array[${value}, null]`, `'{}'::${type}[]`])];
  });
  const row = (change: (value: string) => string) => `select ${values.map((value, i) => `${change(value)} as v${i}`).join()}`;
  const [here] = await db.query(row((value) => value));
  const [numbers] = await db.query<Record<string, number>>(row((value) => `pg_typeof(${value})::oid::int`));
  const [texts] = await db.query<Record<string, string | null>>(row((value) => `case when ${value} is not null then format('%s', ${value}) end`));
  // Neon sends every value as text, with the number of its type.
  const names = values.map((_, i) => `v${i}`);
  vi.stubGlobal("fetch", async () => Response.json({ command: "SELECT", rowCount: 1, fields: names.map((name) => ({ name, dataTypeID: numbers![name] })), rows: [names.map((name) => texts![name])] }));
  const [there] = await neonDb("postgresql://user:word@db.example.com/x").query("select 1").finally(() => vi.unstubAllGlobals());
  for (const [i, name] of names.entries()) expect(there![name], values[i]).toEqual(here![name]);
  expect([here!.v0, here!.v2, here!.v8, here!.v10]).toEqual([9007199254740991, [9007199254740991, null], "2026-12-25", ["2026-12-25", null]]);
});

it("never rounds a number that is too large", async () => {
  await expect(db.query("select 9007199254740993::bigint as id")).rejects.toThrow("too large");
  await expect(db.query("select array[9007199254740993::bigint] as ids")).rejects.toThrow("too large");
});

it("refuses punctuation-only names in the database too", async () => {
  const look = await addLook("Acme", "One");
  for (const name of ["-", "+", "(-)", "'", "///"]) {
    await expect(addLook(name, "Two")).rejects.toThrow("check");
    await expect(addLook("Acme", name)).rejects.toThrow("check");
    await expect(addOutsideTwin(look, "Acme", name)).rejects.toThrow("check");
    await expect(addOutsideTwin(look, name, "Two")).rejects.toThrow("check");
  }
});

it("refuses credentials, ports, backslashes and controls before URL repair", async () => {
  for (const url of ["https://@example.com/", "https://example.com:443/", "https://example.com/a\\b", "https://example.com/a\tb", "https://example.com/a\nb", "https://example.com/a\u200bb", "https://example.com/a\u202eb", `https://${"a".repeat(64)}.org/`, `https://${"a.".repeat(130)}org/`]) {
    expect(webLink.safeParse(url).success, url).toBe(false);
    expect(await db.query("select is_web_link($1) as ok", [url])).toEqual([{ ok: false }]);
  }
});

it("refuses two guide links on the same site in the database too", async () => {
  const version = await addVersion(await addLook("Acme", "One"));
  for (const [source_url, other] of [[link, link], [link, "https://www.example.com/"], ["https://abc.de/", "https://www.abc.de/"], ["https://a.example.co.uk/", "https://b.example.co.uk/"], ["https://ne.de/quote", "https://www.ne.de/quote"], ["https://a.com.xx/", "https://b.com.xx/"]]) {
    await expect(addPrice(version, { basis: "guides", evidence_count: 2, high_cents: 12_000, source_url, more_source_urls: [other] })).rejects.toThrow("check");
  }
});

it("returns similar names for checking without merging distinct looks", async () => {
  const plain = await addLook("Acme", "Model O Wireless");
  const suffix = await addLook("Acme", "Model O- Wireless");
  const candidates = await db.query<{ look_id: number }>("select look_id from similar_looks('ACME', 'Model O - Wireless') order by look_id");
  expect(candidates).toEqual([{ look_id: plain }, { look_id: suffix }]);
  expect(await db.query("select look_id from similar_looks('Other', 'Model O - Wireless')")).toEqual([]);
  expect(await db.query("select look_id from similar_looks('Acme', 'Galaxy S24+')")).toEqual([]);
  expect(await db.query("select count(*)::int as n from looks")).toEqual([{ n: 2 }]);
});

it("stores every kind of name the app accepts, and finds it again under other spellings", async () => {
  for (const [maker, model, other] of [
    ["be quiet!", "Dark Mount", "Be Quiet dark mount"], ["G.Skill", "Trident Z5", "g.skill trident-z5"], ["Acme", "Zelda: Tears", "ACME zelda tears"], ["Acme", "Prius (2023–2025)", "acme prius 2023-2025"],
    ["Sony", "α7 IV", "SONY Α7 iv"], ["MUJI", "7 Dan", "muji 7dan"], ["Sokół", "Zenit 3", "SOKOL zenit3"], ["Acme", "550", "acme 550"], ["Acme", "V4 75%", "acme v4 75%"], ["Citroën", "C3", "citroen C3"],
  ] as const) {
    expect(lookInput.safeParse({ category: "other", maker, model }).success, model).toBe(true);
    const id = await addLook(maker, model);
    expect(await db.query("select id from looks where maker_key || model_key = name_key($1)", [other]), other).toEqual([{ id }]);
  }
});

it("does not let another picture take over a fingerprint (S5.6)", async () => {
  const look = await addLook("Acme", "One");
  await addFingerprint(await addPicture(look));
  const other = await addLook("Acme", "Two");
  await expect(db.query("update reference_pictures set sha256 = $1", ["f".repeat(64)])).rejects.toThrow("cannot be replaced");
  await expect(db.query("update reference_pictures set look_id = $1", [other])).rejects.toThrow("cannot be replaced");
  await db.query("update reference_pictures set url = 'https://example.com/moved'"); // the same picture under a new address
  expect(await db.query("select count(*)::int as n from fingerprints_models_1")).toEqual([{ n: 1 }]);
});

describe("a check covers exactly what was checked", () => {
  let look: number;
  beforeEach(async () => {
    look = await addKnown("One");
    await addOutsideTwin(look, "Acme", "Two");
    await addLook("Acme", "Three");
    await db.query("insert into look_twins (look_id, twin_id) select min(id), max(id) from looks");
  });

  const facts = {
    looks: ["category = 'car'", "maker = 'Other'", "model = 'Two'", "created_at = now() - interval '1 day'"],
    versions: ["details = '{\"storage\": \"1 TB\"}'", "details = '{}'::jsonb || '{\"a\": \"b\"}'"],
    prices: ["condition = 'new', basis = 'retail'", "low_cents = low_cents - 1", "high_cents = high_cents + 1", "evidence_count = 6", "source_url = 'https://example.org/other'", "source_name = 'Other'", "source_credit = 'Other'", "more_source_urls = array['https://example.org/']", "priced_on = priced_on - 1"],
    look_twins: ["twin_id = twin_id + 1"],
    outside_twins: ["maker = 'Other'", "model = 'Four'", "source_url = 'https://example.org/other'"],
    reference_pictures: ["sha256 = repeat('f', 64)", "credit = 'Other'", "width = 1", "height = 1"],
    fingerprints_models_1: ["numbers = -1 * numbers"],
  };
  it.each(Object.entries(facts).flatMap(([table, changes]) => changes.map((change) => [table, change])))("refuses: update %s set %s", async (table, change) => {
    const checkToo = ["looks", "versions", "prices"].includes(table!) ? ", checked_at = clock_timestamp()" : "";
    const sql = change!.startsWith("numbers") ? "update fingerprints_models_1 set numbers = (select ('[' || string_agg((-x)::text, ',') || ']')::vector from unnest(numbers::real[]) x)" : `update ${table} set ${change}`;
    await expect(db.query(sql)).rejects.toThrow("cannot be replaced");
    if (checkToo) await expect(db.query(sql + checkToo)).rejects.toThrow("cannot be replaced");
  });

  it("allows a new check, and an update that changes nothing", async () => {
    await db.query("update looks set model = model, checked_at = now(), twins_checked_at = now()");
    await db.query("update versions set details = details, checked_at = null");
    await db.query("update prices set high_cents = high_cents, checked_at = now()");
    expect(await known()).toEqual({});
  });

  it("takes a new price only as a new row, which nobody has checked yet", async () => {
    const version = (await db.query<{ id: number }>("select id from versions"))[0]!.id;
    await db.query("delete from prices");
    await addPrice(version, { high_cents: 15_000, checked_at: null });
    expect(await known()).toEqual({});
  });

  it("asks for a new look for twins after a recorded twin goes", async () => {
    await db.query("update looks set twins_checked_at = now()");
    await db.query("delete from look_twins");
    expect(await db.query("select id from looks where twins_checked_at is not null")).toEqual([]);
    expect(await known()).toEqual({ One: "present" });
    await db.query("update looks set twins_checked_at = now()");
    await db.query("delete from outside_twins");
    expect(await known()).toEqual({ One: "unknown" });
    await db.query("update looks set twins_checked_at = now()");
    expect(await known()).toEqual({ One: "none" });
  });

  it.each(["look_twins", "outside_twins"])("asks for a new look for twins after all of %s goes at once", async (table) => {
    await db.query("update looks set twins_checked_at = now()");
    await db.query(`truncate ${table}`);
    expect(await db.query("select id from looks where twins_checked_at is not null")).toEqual([]);
  });

  it("warns on both sides when an outside twin gets an entry of its own", async () => {
    await db.query("delete from look_twins");
    await addKnown("Two");
    await db.query("update looks set twins_checked_at = now()");
    expect(await known()).toEqual({ One: "present", Two: "present" });
    await db.query("delete from outside_twins");
    expect(await known()).toEqual({ One: "unknown", Two: "unknown" });
  });

  it.each([["Acme-", "X5", "Acme-", "X-5"], ["Acme", "Pro X", "Acme Pro", "X"], ["Acme", "910-005620", "Acme", "910005620"], ["ACME", "Café 2", "acme", "Cafe (2)"], ["Acme", "Force 1 '07", "Acme", "Force 1'07"], ["Acme", "S24+", "Acme", "S24 +"], ["Acme", "2.5/3", "Acme", "2 5 3"], ["Acme", "α7", "Acme", "A7"]])("warns too when the twin %j %j is saved as %j %j", async (maker, model, savedMaker, savedModel) => {
    await addOutsideTwin(look, maker, model);
    await addKnown(savedModel, savedMaker);
    await db.query("update looks set twins_checked_at = now()");
    expect((await known())[savedModel]).toBe("present");
  });

  it("can record every name a look can have as an outside twin", async () => {
    const [maker, model] = ["A".repeat(60), "B".repeat(120)];
    await addLook(maker, model);
    await addOutsideTwin(look, maker, model);
  });

  it("still deletes a look together with everything that hangs on it", async () => {
    await db.query("delete from look_twins");
    await db.query("delete from looks where id = $1", [look]);
    expect(await db.query("select (select count(*) from outside_twins)::int + (select count(*) from versions)::int + (select count(*) from prices)::int + (select count(*) from fingerprints_models_1)::int as n")).toEqual([{ n: 0 }]);
  });
});

it("reads a name with and without brackets the same way", async () => {
  for (const start of ["Model O", "Model O-", "Model 3", "Model 3-", "WH-", "M4-"]) for (const end of ["2023", "2", "Wireless", "V2", "Pro", "1000XM5"]) {
    const names = [`${start} ${end}`, `${start} (${end})`, `${start}, ${end}`, `${start}: ${end}`];
    expect(await db.query("select count(distinct name_key(n))::int as keys from unnest($1::text[]) n", [names]), names[1]).toEqual([{ keys: 1 }]);
  }
});

it("moves nothing to another owner", async () => {
  const [one, two] = [await addLook("Acme", "One"), await addLook("Acme", "Two")];
  const [first, second] = [await addVersion(one), await addVersion(two)];
  await addPrice(first);
  await addFingerprint(await addPicture(one));
  const picture = await addPicture(two);
  for (const [change, value] of [["looks set category = $1 where model = 'One'", "car"], ["versions set look_id = $1", two], ["prices set version_id = $1", second], ["fingerprints_models_1 set picture_id = $1", picture]]) {
    await expect(db.query(`update ${change}`, [value]), String(change)).rejects.toThrow("Delete it and add");
  }
});
