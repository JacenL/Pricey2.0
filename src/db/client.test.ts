import { neon } from "@neondatabase/serverless";
import { afterEach, describe, expect, it, vi } from "vitest";
import { neonDb, parsers, withoutAddress } from "./client";

afterEach(() => { vi.unstubAllGlobals(); });

const broken = [
  "postgres://user:hidden-word@db.example.com:99999/x", "postgres://user:hidden-word@", "postgres://user:hidden-word@db.example.com", "postgres://hidden-word@db.example.com/x",
  "https://user:hidden-word@db.example.com/x", "hidden-word", "", "postgres://a user:hidden-word@db.example.123/x", "postgres://user:hidden-word@db.example.123/x", "postgres://user:hidden-word @db.example.com/x",
  "postgres://user:hidden-word@db.example.com/x\n", "\u0001postgres://user:hidden-word@db.example.com/x", "postgres://user:hidden-word@db.example.com/x\u0001", "postgres://user:hidden-word\u00e9@db.example.com/x",
  "postgres://user:hidden-word%zz@db.example.com/x", "postgres://user:hidden-word@db.example.com/x#y", "postgres://user:hidden-word@db.example.com/x?a=\u200b", "postgres://user:hidden@word@db.example.com/x",
];

it.each(broken)("refuses the address %j without repeating it", async (url) => {
  const error = await (async () => neonDb(url).query("select 1"))().catch(String);
  expect(error).toBe("Error: The database address is not valid");
});

it("refuses a long broken address at once", () => {
  const start = performance.now();
  for (const end of ["?application_name=catalogue-db v2", `?${"a".repeat(5_000)} `, `?${"a=b&".repeat(2_000)}%`, `/${"a".repeat(5_000)} `]) {
    expect(() => neonDb(`postgres://user:hidden-word@db.example.com/x${end}`)).toThrow("The database address is not valid");
  }
  expect(performance.now() - start).toBeLessThan(500);
});

it("is needed, because the package repeats the address", async () => {
  expect(await (async () => neon(broken[0]!).query("select 1"))().catch(String)).toContain("hidden-word");
});

it("takes addresses out of messages", () => {
  expect(withoutAddress("cannot reach postgresql://u:p@h/x now")).toBe("cannot reach (database address) now");
});

describe("never repeats a good address either", () => {
  const url = "postgresql://us%40er:hidden-word@ep-a-1.us-east-1.aws.example.com:5432/x?sslmode=require&channel_binding=require";
  /** Everything a log could show of an error. */
  const everything = (value: unknown, seen = new Set<unknown>()): string => {
    if (typeof value !== "object" || value === null) return String(value);
    if (seen.has(value)) return "";
    seen.add(value);
    return [String(value), ...Reflect.ownKeys(value).map((key) => everything(Reflect.get(value, key), seen))].join("\n");
  };
  const answer = (body: object) => async () => new Response(JSON.stringify(body), { status: 400 });

  it.each([
    ["the message of fetch", async () => { throw new TypeError(`"${url}" is an invalid header value`); }],
    ["the cause of fetch", async () => { throw new TypeError("fetch failed", { cause: new Error(url) }); }],
    ["the message of the server", answer({ message: `no such database: ${url}`, code: "3D000" })],
    ["another field of the server", answer({ message: "no such database", code: "3D000", detail: url, hint: url, where: url })],
    ["the code of the server", answer({ message: "no such database", code: url })],
  ])("when it is in %s", async (_, fetch) => {
    vi.stubGlobal("fetch", fetch);
    const error = await neonDb(url).query("select 1").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message.length).toBeGreaterThan(5);
    expect(everything(error)).not.toContain("hidden-word");
  });

  it("but still says what went wrong", async () => {
    vi.stubGlobal("fetch", answer({ message: "duplicate key value violates unique constraint", code: "23505" }));
    await expect(neonDb(url).query("select 1")).rejects.toMatchObject({ message: expect.stringContaining("duplicate key"), code: "23505" });
  });

  it("parses IDs, dates and decimals in together the same way as query", async () => {
    vi.stubGlobal("fetch", async () => Response.json({
      results: [
        {
          command: "SELECT",
          rowCount: 1,
          fields: [
            { name: "id", dataTypeID: 20 },
            { name: "day", dataTypeID: 1082 },
            { name: "amount", dataTypeID: 1700 },
          ],
          rows: [["9007199254740991", "2026-12-25", "12.50"]],
        },
        {
          command: "SELECT",
          rowCount: 1,
          fields: [{ name: "ids", dataTypeID: 1016 }],
          rows: [["{1,2,NULL}"]],
        },
      ],
    }));
    const rows = await neonDb(url).together([["select 1"], ["select 2"]]);
    expect(rows).toEqual([
      [{ id: 9007199254740991, day: "2026-12-25", amount: "12.50" }],
      [{ ids: [1, 2, null] }],
    ]);
  });

  it("never repeats the address when together fails, and keeps the server code", async () => {
    vi.stubGlobal("fetch", answer({ message: `no such database: ${url}`, code: "3D000", detail: url, hint: url }));
    const error = await neonDb(url).together([["select 1"]]).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error & { code?: string }).code).toBe("3D000");
    expect((error as Error).message).toContain("(database address)");
    expect(everything(error)).not.toContain("hidden-word");
  });
});

it("reads bytes as the database sends them by default, and refuses the older form instead of losing them", () => {
  const read = parsers[17]!;
  expect(read("\\x414243")).toEqual(new Uint8Array([65, 66, 67]));
  expect(read("\\x")).toEqual(new Uint8Array());
  expect(() => read("ABC")).toThrow("bytes in a form");
});
