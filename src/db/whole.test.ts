import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openWhole } from "./copy";
import { neonWhole, runWhole, type Whole } from "./whole";

const url = "postgresql://us%40er:hidden-word@ep-a-1.us-east-1.aws.example.com:5432/x?sslmode=require&channel_binding=require";

let pg: PGlite;
let open = 0;
/** What the server does with a message that has this text in it, instead of answering. */
let trouble: { text: string; how: "break" | "answer, then break" | "refuse" } | null = null;

const message = (type: string, ...parts: (string | number[])[]) => {
  const body = Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(`${part}\0`) : Buffer.from(part))));
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};

const servers = new Set<Server>();
/** The other end of the Neon package's WebSocket: a small Postgres in memory. Nothing leaves this computer. */
class Server extends EventTarget {
  binaryType = "arraybuffer";
  readyState = 1;
  private waiting = Buffer.alloc(0);
  private started = false;
  private skipping = false; // after an error, until the client says "S"
  private turn = Promise.resolve();
  constructor(address: string) {
    super();
    if (address.includes("hidden-word")) throw new Error("the address of the socket holds the password");
    open += 1;
    servers.add(this);
    setTimeout(() => this.dispatchEvent(new Event("open")));
  }
  send(data: Uint8Array) {
    this.waiting = Buffer.concat([this.waiting, data]);
    this.turn = this.turn.then(() => this.read());
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    // A server undoes what a closed connection left open.
    void this.turn.then(async () => { await pg.exec("rollback"); open -= 1; this.dispatchEvent(new Event("close")); });
  }
  private answer(data: Uint8Array) {
    if (this.readyState === 1) this.dispatchEvent(new MessageEvent("message", { data: Uint8Array.from(data).buffer }));
  }
  private async read() {
    while (this.waiting.length >= (this.started ? 5 : 4)) {
      const length = this.started ? this.waiting.readInt32BE(1) + 1 : this.waiting.readInt32BE(0);
      if (this.waiting.length < length) return;
      const next = this.waiting.subarray(0, length);
      this.waiting = this.waiting.subarray(length);
      if (!this.started) {
        this.started = true;
        this.answer(message("R", [0, 0, 0, 3])); // asks for the password
      } else if (next[0] === 0x70) {
        this.answer(Buffer.concat([message("R", [0, 0, 0, 0]), message("Z", [0x49])]));
      } else if (next[0] === 0x58) {
        this.close();
      } else {
        const mine = trouble && next.includes(trouble.text) ? trouble.how : null;
        if (mine === "refuse") {
          this.answer(message("E", "SERROR", "C53300", `Mno room at ${url}`, `D${url}`, [0]));
          this.skipping = next[0] !== 0x51;
          if (!this.skipping) this.answer(message("Z", [0x45]));
          continue;
        }
        if (this.skipping && next[0] !== 0x53) continue;
        this.skipping = false;
        if (mine !== "break") {
          const data = await pg.execProtocolRaw(Uint8Array.from(next));
          if (!mine) { this.answer(data); continue; }
        }
        this.close();
        return;
      }
    }
  }
}

beforeAll(async () => {
  pg = await PGlite.create();
  await pg.exec("create table notes (id bigint generated always as identity primary key, words text unique)");
});
beforeEach(async () => {
  vi.stubGlobal("WebSocket", Server);
  trouble = null;
  servers.clear();
  await pg.exec("truncate notes");
});
afterEach(() => { vi.unstubAllGlobals(); });

const saved = async () => {
  await vi.waitFor(() => { expect(open).toBe(0); });
  return (await pg.query<{ words: string }>("select words from notes order by id")).rows.map(({ words }) => words);
};
const write = (keep: boolean, ...words: string[]) => neonWhole(url)(async (db) => {
  for (const word of words) await db.query("insert into notes (words) values ($1)", [word]);
  return { keep, result: words.length };
});
/** Everything a log could show of an error. */
const everything = (value: unknown, seen = new Set<unknown>()): string => {
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  return [String(value), ...Reflect.ownKeys(value).map((key) => everything(Reflect.get(value, key), seen))].join("\n");
};

describe("neonWhole", () => {
  afterEach(() => vi.waitFor(() => { expect(open).toBe(0); })); // the connection is always closed

  it("keeps everything or nothing, as the work decides, and gives its result", async () => {
    expect(await write(false, "a", "b")).toBe(2);
    expect(await saved()).toEqual([]);
    expect(await write(true, "a", "b")).toBe(2);
    expect(await saved()).toEqual(["a", "b"]);
  });

  it("undoes everything after an error of the work, and passes that error on", async () => {
    const reason = new Error("not today");
    await expect(neonWhole(url)(async (db) => {
      await db.query("insert into notes (words) values ('a')");
      throw reason;
    })).rejects.toBe(reason);
    expect(await saved()).toEqual([]);
  });

  it("goes on after a mistake inside a savepoint", async () => {
    await neonWhole(url)(async (db) => {
      await db.query("insert into notes (words) values ('a')");
      await db.query("savepoint entry");
      await expect(db.query("insert into notes (words) values ('a')")).rejects.toMatchObject({ code: "23505", message: expect.stringContaining("duplicate key") });
      await db.query("rollback to savepoint entry");
      await db.query("insert into notes (words) values ('b')");
      return { keep: true, result: null };
    });
    expect(await saved()).toEqual(["a", "b"]);
  });

  it("says so when the database undoes everything although the work wanted to keep it", async () => {
    await expect(neonWhole(url)(async (db) => {
      await db.query("insert into notes (words) values ('a')");
      await db.query("select 1 / 0").catch(() => {});
      return { keep: true, result: null };
    })).rejects.toThrow("The database undid everything at the end");
    expect(await saved()).toEqual([]);
  });

  it("gives IDs, dates, decimals and bytes in the same form as neonDb", async () => {
    const rows = await neonWhole(url)(async (db) => ({
      keep: false,
      result: await db.query("select 9007199254740991::bigint as id, '2026-12-25'::date as day, 12.50::numeric as amount, '{1,2,NULL}'::bigint[] as ids, $1::text[] as words, '\\x4142'::bytea as bytes", [["a", "b"]]),
    }));
    expect(rows).toEqual([{ id: 9007199254740991, day: "2026-12-25", amount: "12.50", ids: [1, 2, null], words: ["a", "b"], bytes: new Uint8Array([65, 66]) }]);
  });

  it.each([
    ["a connection that breaks in the middle", "insert into", "break", []],
    ["a commit that never arrives", "commit", "break", []],
    ["a commit whose answer is lost", "commit", "answer, then break", ["a"]],
    ["an error with the address in it", "insert into", "refuse", []],
    ["an error at the end with the address in it", "commit", "refuse", []],
    ["an error at the start", "begin", "refuse", []],
  ] as const)("fails after %s, without the address", async (_, text, how, left) => {
    trouble = { text, how };
    const error = await write(true, "a").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message.length).toBeGreaterThan(5);
    expect(everything(error)).not.toContain("hidden-word");
    if (how === "refuse") expect(error).toMatchObject({ code: "53300", message: "no room at (database address)" });
    expect(await saved()).toEqual(left);
  });

  it("does not end the program when the connection breaks between two questions", async () => {
    await expect(neonWhole(url)(async (db) => {
      await db.query("insert into notes (words) values ('a')");
      for (const server of servers) server.close();
      await vi.waitFor(() => { expect(open).toBe(0); });
      await db.query("insert into notes (words) values ('b')");
      return { keep: true, result: null };
    })).rejects.toThrow(/connection/i);
    expect(await saved()).toEqual([]);
  });

  it("fails when there is no connection at all, without the address", async () => {
    vi.stubGlobal("WebSocket", class { constructor() { throw new Error(`cannot reach ${url}`); } });
    const error = await write(true, "a").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(everything(error)).not.toContain("hidden-word");
  });

  it("refuses a broken address without repeating it", () => {
    expect(() => neonWhole("postgres://user:hidden-word@db.example.com:99999/x")).toThrow(/^The database address is not valid$/);
  });
});

it("undoes everything also when the rollback gets no answer, and still gives the result", async () => {
  const asked: string[] = [];
  const connection = { query: async (text: string) => { asked.push(text); if (text === "rollback") throw new Error("gone"); return { rows: [], command: "" }; } };
  expect(await runWhole(connection, async () => ({ keep: false, result: 5 }))).toBe(5);
  expect(asked).toEqual(["begin", "rollback"]);
});

describe("openWhole", () => {
  const known = { dev: createHash("sha256").update("br-dev").digest("hex") };
  const settings = { DATABASE_URL_UNPOOLED: "address" };
  /** Notes every question of the one transaction. */
  const connect = (id: string | null, asked: string[]) => (): Whole => async (work) => (await work({
    query: async <Row>(text: string) => { asked.push(text); return [{ id }] as Row[]; },
  })).result;
  const work = async (db: Parameters<Parameters<Whole>[0]>[0]) => { await db.query("the work"); return { keep: true, result: "done" }; };

  it("asks inside the same transaction which copy it is, before anything else", async () => {
    const asked: string[] = [];
    expect(await openWhole("dev", settings, connect("br-dev", asked), known)(work)).toBe("done");
    expect(asked).toEqual([expect.stringContaining("neon.branch_id"), "the work"]);
  });

  it("does nothing on another copy", async () => {
    for (const id of ["br-other", null]) {
      const asked: string[] = [];
      await expect(openWhole("dev", settings, connect(id, asked), known)(work)).rejects.toThrow("does not belong to dev");
      expect(asked).toHaveLength(1);
    }
  });

  it("names a wrong copy or a missing address before it connects", () => {
    const never = () => { throw new Error("connected"); };
    for (const wanted of [undefined, "", "production", "constructor"]) expect(() => openWhole(wanted, settings, never, known)).toThrow("Name the database copy to change: dev");
    expect(() => openWhole("dev", {}, never, known)).toThrow("no address");
  });
});
