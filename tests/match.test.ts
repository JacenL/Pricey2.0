import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { POST } from "@/app/api/match/route";
import { limits } from "@/match/rule";
import type { MatchAnswer } from "@/match/types";
import { sessionCookie } from "@/server/auth/session";
import { match } from "@/server/match";
import { testDb } from "./test-db";

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock("@/server/db", () => ({
  appDb: () => {
    if (!state.db) throw new Error("DATABASE_URL is missing");
    return state.db;
  },
}));

let db: Db;
let version: string;
beforeAll(async () => {
  vi.stubEnv("SESSION_KEY", "k".repeat(43));
  db = await testDb();
});
beforeEach(async () => {
  state.db = db;
  await db.query("truncate looks, look_twins, door, password_tries cascade");
  await db.query("select set_password('not used here')");
  version = (await db.query<{ version: string }>("select version from door"))[0]!.version;
});

/** Made-up numbers that agree this much with a tap on direction 0. `side` keeps looks apart from each other. */
const alike = (much: number, side: number) => Array.from({ length: 512 }, (_, i) => (i === 0 ? much : i === side ? Math.sqrt(1 - much * much) : 0));
const tap = alike(1, 1).map((n) => n * 7); // the phone does not scale its numbers
const one = async (text: string, params: unknown[]) => (await db.query<{ id: string }>(`${text} returning id::text`, params))[0]!.id;

let side = 1;
async function addLook(model: string, photos: number[], name = 0.2, twinsChecked = true) {
  const look = await one("insert into looks (category, maker, model, checked_at, twins_checked_at) values ('headphones', 'Acme', $1, now(), $2)", [model, twinsChecked ? "2026-12-25" : null]);
  const basic = await one("insert into versions (look_id, checked_at) values ($1, now())", [look]);
  await db.query(`insert into prices (version_id, condition, low_cents, high_cents, basis, evidence_count, source_url, source_name, source_credit, priced_on, checked_at)
    values ($1, 'used', 9000, 12000, 'listings', 6, 'https://example.com/used', 'Example', 'Data by Example', '2026-12-24', now()), ($1, 'new', 20000, 20000, 'retail', 1, 'https://example.com/new', 'Example', null, '2026-12-25', now())`, [basic]);
  for (const photo of photos) {
    side += 1;
    const picture = await one("insert into reference_pictures (look_id, url, sha256, width, height) values ($1, 'https://example.com/p', $2, 9, 9)", [look, side.toString(16).padStart(64, "0")]);
    await db.query("insert into fingerprints_models_1 values ($1, $2)", [picture, `[${alike(photo, side).join()}]`]);
  }
  await db.query("insert into name_fingerprints_models_1 values ($1, $2, $3)", [look, model, `[${alike(name, 511).join()}]`]);
  return look;
}
const names = (answer: MatchAnswer | null) => (answer?.answer === "known" ? answer.item.model : answer?.choices.map((item) => item.model));

describe("match (S3.1)", () => {
  it("names the look and sends its checked prices with their sources", async () => {
    const look = await addLook("One", [0.5, 0.9]);
    await addLook("Two", [0.7]);
    const pro = await one("insert into versions (look_id, details, checked_at) values ($1, '{\"edition\": \"Pro\"}', now())", [look]);
    await db.query("insert into versions (look_id, details) values ($1, '{\"edition\": \"Not checked\"}')", [look]);
    expect(await match(db, version, tap)).toEqual({
      answer: "known",
      item: {
        id: look, category: "headphones", maker: "Acme", model: "One",
        versions: [
          { id: expect.any(String), details: {}, prices: [
            { condition: "new", lowCents: 20000, highCents: 20000, basis: "retail", pricedOn: "2026-12-25", sourceUrl: "https://example.com/new", sourceName: "Example", sourceCredit: null },
            { condition: "used", lowCents: 9000, highCents: 12000, basis: "listings", pricedOn: "2026-12-24", sourceUrl: "https://example.com/used", sourceName: "Example", sourceCredit: "Data by Example" },
          ] },
          { id: pro, details: { edition: "Pro" }, prices: [] },
        ],
      },
    });
  });

  it("leaves out prices nobody has checked", async () => {
    await addLook("One", [0.9]);
    await db.query("update prices set checked_at = null where condition = 'used'");
    const answer = await match(db, version, tap);
    expect(answer?.answer === "known" && answer.item.versions[0]!.prices.map((price) => price.condition)).toEqual(["new"]);
  });

  it("uses a look's best photo, so many poor ones do not help", async () => {
    await addLook("Many poor", [0.7, 0.7, 0.7, 0.7, 0.7]);
    await addLook("One good", [0.1, 0.95]);
    expect(names(await match(db, version, tap))).toBe("One good");
  });

  it("lets the name reorder looks whose photos are equally good", async () => {
    await addLook("Wrong name", [0.9], 0.05);
    await addLook("Right name", [0.9], 0.35);
    expect(names(await match(db, version, tap))).toEqual(["Right name", "Wrong name"]);
  });

  it("never lets a fitting name beat a look with a much better photo", async () => {
    await addLook("Name fit", [0.78], 0.35);
    await addLook("Photo fit", [0.95], 0.05);
    expect(names(await match(db, version, tap))).toEqual(["Name fit", "Photo fit"]);
  });

  it("checks the best photo even when three or more choices stand before it by score", async () => {
    await addLook("Best score", [0.8], 0.4);
    await addLook("Two", [0.7], 0.35);
    await addLook("Three", [0.7], 0.34);
    await addLook("Four", [0.7], 0.33);
    await addLook("Best photo", [0.95], 0.01);
    expect(names(await match(db, version, tap))).toEqual(["Best score", "Two", "Three"]);
  });

  it("gives choices, not an answer, for near twins and looks nobody checked for twins", async () => {
    const [a, b] = [await addLook("One", [0.95]), await addLook("Two", [0.7])];
    await db.query("insert into look_twins values ($1, $2)", [a, b]);
    expect(names(await match(db, version, tap))).toEqual(["One", "Two"]);
    await db.query("truncate look_twins");
    expect(names(await match(db, version, tap))).toEqual(["One", "Two"]); // someone has to look for twins again first
    await db.query("update looks set twins_checked_at = now()");
    expect(names(await match(db, version, tap))).toBe("One");
    await db.query("update looks set twins_checked_at = null");
    expect(names(await match(db, version, tap))).toEqual(["One", "Two"]);
  });

  it("still shows a look that fits, however many with better names and poor photos stand before it", async () => {
    await addLook("A", [0.64], 0.35);
    await addLook("B", [0.63], 0.34);
    await addLook("C", [0.62], 0.33);
    for (const [model, photo, name] of [["D", 0.74, 0.2], ["E", 0.73, 0.2], ["F", 0.72, 0.2], ["G", 0.71, 0.2]] as const) await addLook(model, [photo], name);
    expect(names(await match(db, version, tap))).toEqual(["D", "E", "F"]);
    // The looks with poor photos are not shown, but they still count for how far ahead the best one is.
    await addLook("Best", [0.95], 0.1);
    expect(names(await match(db, version, tap))).toEqual(["Best", "D", "E"]);
  });

  it("counts a value that is exactly on a limit, although the database keeps fewer digits", async () => {
    const { photo, choice, lead, ahead } = limits;
    await addLook("On the limit", [photo]);
    expect(names(await match(db, version, tap))).toBe("On the limit");
    await addLook("Just enough behind", [photo - ahead], 0.2 + ahead - lead);
    expect(names(await match(db, version, tap))).toBe("On the limit");
    await db.query("truncate looks cascade");
    await addLook("Just a choice", [choice]);
    await addLook("Just not", [choice - 0.001]);
    expect(names(await match(db, version, tap))).toEqual(["Just a choice"]);
  });

  it("stays right when the database loses the most digits: many tiny numbers beside a large one", async () => {
    const tiny = Math.sqrt(0.00001 / 509);
    const spread = (photo: number, at: 1 | 2) => Array.from({ length: 512 }, (_, i) => (i === 0 ? Math.sqrt(photo - 0.00001) : i === at ? Math.sqrt(1 - photo) : i < 3 ? 0 : tiny));
    for (const [photo, sure] of [[limits.photo, true], [limits.photo - 0.001, false]] as const) {
      await db.query("truncate looks cascade");
      const look = await addLook("Spread out", []);
      const picture = await one("insert into reference_pictures (look_id, url, sha256, width, height) values ($1, 'https://example.com/p', $2, 9, 9)", [look, "f".repeat(64)]);
      await db.query("insert into fingerprints_models_1 values ($1, $2)", [picture, `[${spread(photo, 1).join()}]`]);
      expect((await match(db, version, spread(photo, 2)))?.answer).toBe(sure ? "known" : "unsure");
    }
  });

  it("deletes password tries older than a day, like every other use of a session", async () => {
    await db.query("insert into password_tries (address, wrong, tried_at) values ('one', true, now() - interval '2 days'), ('two', true, now())");
    await match(db, version, tap);
    expect(await db.query("select address from password_tries")).toEqual([{ address: "two" }]);
  });

  it("never shows a look that is not known yet (S5.3)", async () => {
    const look = await addLook("New find", [0.99]);
    await addLook("Two", [0.7]);
    await db.query("update looks set checked_at = null where id = $1", [look]);
    expect(names(await match(db, version, tap))).toEqual(["Two"]);
    await db.query("update looks set checked_at = now()");
    await db.query("delete from name_fingerprints_models_1 where look_id = $1", [look]);
    expect(names(await match(db, version, tap))).toEqual(["Two"]);
  });

  it("never keeps a name fingerprint for another name (S5.6)", async () => {
    await addLook("One", [0.95]);
    await expect(db.query("update looks set model = 'Two'")).rejects.toThrow("cannot be replaced");
    await expect(db.query("update name_fingerprints_models_1 set words = 'Two'")).rejects.toThrow("cannot be replaced");
  });

  it("says unsure for an empty database, and nothing at all to an old session", async () => {
    expect(await match(db, version, tap)).toEqual({ answer: "unsure", choices: [] });
    await addLook("One", [0.9]);
    expect(await match(db, crypto.randomUUID(), tap)).toBeNull();
  });
});

describe("POST /api/match", () => {
  const send = async (body: unknown, headers: Record<string, string> = {}, v = version) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const cookie = (await sessionCookie(v)).split(";")[0]!;
    return POST(new NextRequest("https://pricey.example/api/match", { method: "POST", body: text, headers: { cookie, origin: "https://pricey.example", host: "pricey.example", "content-length": String(text.length), ...headers } }));
  };
  const good = { model: "models-1", fingerprint: tap };

  it("answers a signed-in phone and is never saved by a browser", async () => {
    await addLook("One", [0.9]);
    const response = await send(good);
    expect([response.status, response.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(names((await response.json()) as MatchAnswer)).toBe("One");
  });

  it("needs only one trip to the database", async () => {
    const query = vi.fn(db.query);
    state.db = { query: query as Db["query"] };
    await send(good);
    expect(query).toHaveBeenCalledOnce();
  });

  it.each([
    ["broken text", "{"], ["nothing", {}], ["another model (S5.6)", { ...good, model: "models-2" }], ["too few numbers", { ...good, fingerprint: tap.slice(1) }],
    ["words", { ...good, fingerprint: tap.map(String) }], ["only zeros", { ...good, fingerprint: tap.map(() => 0) }], ["missing numbers", { ...good, fingerprint: tap.map(() => null) }],
    ["huge numbers", { ...good, fingerprint: tap.map(() => 1e300) }], ["a picture as well", { ...good, picture: "data" }],
  ])("refuses %s", async (_, body) => expect((await send(body)).status).toBe(400));

  it("refuses other sites and huge requests", async () => {
    expect((await send(good, { origin: "https://evil.example" })).status).toBe(400);
    expect((await send(good, { "content-length": "20001" })).status).toBe(400);
  });

  it("says signed out after a password change, and unavailable without a database", async () => {
    expect((await send(good, {}, crypto.randomUUID())).status).toBe(401);
    state.db = undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await send(good)).status).toBe(503);
    expect(log.mock.calls.map((call) => call.join(" "))).toEqual([expect.stringContaining("DATABASE_URL is missing")]);
    log.mockRestore();
  });
});
