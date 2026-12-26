import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { unstable_doesMiddlewareMatch as proxyRuns } from "next/experimental/testing/server";
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Db } from "@/db/client";
import { POST } from "@/app/api/password/route";
import { config, proxy } from "@/proxy";
import { addressOf } from "@/server/auth/address";
import { delayFor, tryPassword } from "@/server/auth/door";
import { hashPassword, isPassword } from "@/server/auth/password";
import { cookieName, readSession, sessionCookie } from "@/server/auth/session";
import { testDb } from "./test-db";

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock("@/server/db", () => ({
  appDb: () => {
    if (!state.db) throw new Error("DATABASE_URL is missing");
    return state.db;
  },
}));

const site = "https://pricey.example";
const password = "made up for this test";
const none = async () => {};
let db: Db;
let hash: string;

beforeAll(async () => {
  vi.stubEnv("SESSION_KEY", "k".repeat(43));
  db = await testDb();
  hash = await hashPassword(password);
});
beforeEach(async () => {
  state.db = db;
  await db.query("truncate door, password_tries");
  await db.query("select set_password($1)", [hash]);
});

const version = async () => (await db.query<{ version: string }>("select version from door"))[0]!.version;
const cookieFor = async (v: string) => (await sessionCookie(v)).split(";")[0]!;
const ask = (path: string, cookie?: string) => new NextRequest(new URL(path, site), { headers: cookie ? { cookie } : {} });
const tries = async () => (await db.query<{ n: number }>("select count(*)::int as n from password_tries"))[0]!.n;
const age = (minutes: number) => db.query("update password_tries set tried_at = tried_at - make_interval(secs => $1::int)", [minutes * 60]);
const wrong = async (address: string, times: number) => {
  for (let i = 0; i < times; i++) expect((await tryPassword(db, address, "wrong", none)).result).toBe("wrong");
};
/** Fast tries: the slow password check is tested once, not a hundred times. */
const start = async (address: string) => (await db.query<{ try_id: string | null; blocked: number | null; must_wait: boolean }>("select try_id::text, blocked_seconds as blocked, must_wait from begin_password_try($1)", [address]))[0]!;
const finish = async (id: string, isWrong: boolean) => (await db.query<{ finished: boolean }>("select finish_password_try($1, $2, (select version from door)) as finished", [id, isWrong]))[0]!.finished;
const begin = async (address: string) => {
  const row = await start(address);
  expect(row.must_wait).toBe(false);
  if (row.try_id) expect(await finish(row.try_id, true)).toBe(true);
  return row.blocked;
};

/** Runs a step in the database, with v as the current version, and fails when that reads all of password_tries. */
const withoutFullScan = async (step: string, on = db) => {
  const scans = "select coalesce(sum(seq_scan), 0)::int from pg_stat_xact_user_tables where relname = 'password_tries'";
  await on.query(`do $$ declare before int := (${scans}); v uuid := (select version from door); begin
    ${step};
    if (${scans}) <> before then raise exception 'the whole table was read'; end if;
  end $$`);
};

describe("passwords", () => {
  it("keeps only a slow hash that is different each time", async () => {
    const again = await hashPassword(password);
    expect(again).not.toBe(hash);
    expect(again).not.toContain(password);
    expect(await isPassword(password, again)).toBe(true);
    expect(await isPassword(`${password} `, again)).toBe(false);
    await expect(isPassword(password, "plain")).rejects.toThrow("unknown form");
  });
});

describe("tries (S6.2)", () => {
  it("lets the right password in and does not count it", async () => {
    expect(await tryPassword(db, "a", password, none)).toEqual({ result: "ok", version: await version() });
    expect(await tries()).toBe(0);
  });

  it("counts only passwords that were compared and are wrong", async () => {
    await db.query("truncate door");
    for (let i = 0; i < 11; i++) await expect(tryPassword(db, "a", password, none)).rejects.toThrow("No password has been set");
    await db.query("select set_password('not a hash')");
    for (let i = 0; i < 11; i++) await expect(tryPassword(db, "a", password, none)).rejects.toThrow("unknown form");
    expect(await tries()).toBe(0);
    await db.query("select set_password($1)", [hash]);
    expect((await tryPassword(db, "a", password, none)).result).toBe("ok");
  });

  it("refuses even the right password after ten wrong tries, for 15 minutes, from that address only", async () => {
    await wrong("a", 1);
    for (let i = 0; i < 9; i++) expect(await begin("a")).toBeNull();
    const answer = await tryPassword(db, "a", password, none);
    expect(answer).toMatchObject({ result: "blocked" });
    expect((answer as { seconds: number }).seconds).toBeGreaterThan(14 * 60);
    expect((await tryPassword(db, "b", password, none)).result).toBe("ok");
    await age(14.5);
    expect((await tryPassword(db, "a", password, none)).result).toBe("blocked");
    await age(0.6);
    expect((await tryPassword(db, "a", password, none)).result).toBe("ok");
  });

  it("counts the 15 minutes from the tenth try, not from the first", async () => {
    for (let i = 0; i < 9; i++) await begin("a");
    await age(14);
    expect(await begin("a")).toBeNull();
    await age(14);
    expect(await begin("a")).toBeGreaterThan(0);
  });

  it("does not block ten wrong tries spread over a longer time", async () => {
    for (let i = 0; i < 30; i++) {
      expect(await begin("a")).toBeNull();
      await age(2);
    }
  });

  it("lets ten of forty tries at the same moment start, makes thirty wait, and blocks once those ten are wrong", async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, () => start("a")));
    const started = answers.filter((row) => row.try_id !== null);
    expect(started).toHaveLength(10);
    expect(answers.filter((row) => row.must_wait)).toHaveLength(30);
    expect(await tries()).toBe(10);
    for (const row of started) expect(await finish(row.try_id!, true)).toBe(true);
    const later = await Promise.all(Array.from({ length: 30 }, () => start("a")));
    expect(later.every((row) => row.blocked !== null && row.blocked > 0 && row.try_id === null)).toBe(true);
  });

  it("does not block when nine wrong tries are followed by two right passwords at once", async () => {
    for (let i = 0; i < 9; i++) expect(await begin("a")).toBeNull();
    const first = await start("a");
    expect(first.try_id).not.toBeNull();
    expect(first.blocked).toBeNull();
    // While the first right password is still being compared, the second must wait instead of being blocked.
    const waits: number[] = [];
    let released = false;
    const second = tryPassword(db, "a", password, async (ms) => {
      waits.push(ms);
      if (!released) {
        released = true;
        expect(await finish(first.try_id!, false)).toBe(true);
      }
    });
    expect(await second).toEqual({ result: "ok", version: await version() });
    expect(waits).toEqual([250, 0]);
  });

  it("lets two right passwords in at the same moment after nine wrong tries", async () => {
    await wrong("a", 9);
    const answers = await Promise.all([tryPassword(db, "a", password), tryPassword(db, "a", password)]);
    expect(answers).toEqual(Array(2).fill({ result: "ok", version: await version() }));
    expect(await tries()).toBe(9);
  });

  it("waits 0.25, 0.5, 1 and 2 seconds when ten tries are already running, then throws without blocking", async () => {
    for (let i = 0; i < 10; i++) expect((await start("a")).try_id).not.toBeNull();
    const waits: number[] = [];
    await expect(tryPassword(db, "a", password, async (ms) => void waits.push(ms))).rejects.toThrow();
    expect(waits).toEqual([250, 500, 1_000, 2_000]);
    // A leftover try older than 40 seconds is removed, so a right password gets in after that.
    await db.query("update password_tries set tried_at = clock_timestamp() - interval '41 seconds' where id = (select min(id) from password_tries)");
    expect(await tryPassword(db, "a", password, none)).toEqual({ result: "ok", version: await version() });
  });

  it("tells nothing if finish_password_try fails or returns false, and does not block after a failed delete", async () => {
    for (let i = 0; i < 9; i++) expect(await begin("fail-delete")).toBeNull();
    const failingDb: Db = {
      query: async <Row>(text: string, params: unknown[] = []) => {
        if (text.includes("finish_password_try")) throw new Error("database vanished");
        return db.query<Row>(text, params);
      },
    };
    await expect(tryPassword(failingDb, "fail-delete", password, none)).rejects.toThrow("database vanished");
    // The unfinished try is cleared after 40 seconds and never counted as wrong.
    await db.query("update password_tries set tried_at = clock_timestamp() - interval '41 seconds' where not wrong");
    expect(await tryPassword(db, "fail-delete", password, none)).toEqual({ result: "ok", version: await version() });
    // If finish_password_try returns false, tryPassword throws instead of revealing right or wrong.
    const vanishedDb: Db = {
      query: async <Row>(text: string, params: unknown[] = []) => {
        if (text.includes("finish_password_try")) return [{ finished: false }] as Row[];
        return db.query<Row>(text, params);
      },
    };
    await expect(tryPassword(vanishedDb, "vanished-right", password, none)).rejects.toThrow("The password try could not be finished");
    await expect(tryPassword(vanishedDb, "vanished-wrong", "wrong", none)).rejects.toThrow("The password try could not be finished");
  });

  it("holds back new tries when a slow tenth try could still block after the first nine leave 15 minutes", async () => {
    for (let i = 0; i < 9; i++) expect(await begin("slow-tenth")).toBeNull();
    await db.query("update password_tries set tried_at = tried_at - interval '899 seconds'");
    const tenth = await start("slow-tenth");
    expect(tenth.try_id).not.toBeNull();
    // Two seconds later the first nine are 901s old, outside 15 minutes, while the tenth is still being compared.
    await db.query("update password_tries set tried_at = tried_at - interval '2 seconds'");
    const next = await start("slow-tenth");
    expect(next.must_wait).toBe(true);
    expect(next.try_id).toBeNull();
    expect(next.blocked).toBeNull();
    // Once the tenth finishes wrong, the address is blocked.
    expect(await finish(tenth.try_id!, true)).toBe(true);
    const after = await start("slow-tenth");
    expect(after.blocked).toBeGreaterThan(0);
    expect(after.try_id).toBeNull();
  });

  it("clears and ignores leftover tries from other addresses when counting tries_everywhere", async () => {
    await db.query("insert into password_tries (address, tried_at, wrong) select 'stale' || n, clock_timestamp() - interval '41 seconds', false from generate_series(1, 60) n");
    const wait = vi.fn(none);
    expect((await tryPassword(db, "fresh", password, wait)).result).toBe("ok");
    expect(wait).toHaveBeenCalledExactlyOnceWith(0);
    expect(await tries()).toBe(0);
  });

  it("refuses to finish a try older than 40 seconds", async () => {
    const first = await start("expired-wrong");
    await db.query("update password_tries set tried_at = clock_timestamp() - interval '41 seconds' where id = $1", [first.try_id]);
    expect(await finish(first.try_id!, true)).toBe(false);
    const rows = await db.query<{ wrong: boolean }>("select wrong from password_tries where id = $1", [first.try_id]);
    expect(rows[0]!.wrong).toBe(false);

    const second = await start("expired-right");
    await db.query("update password_tries set tried_at = clock_timestamp() - interval '41 seconds' where id = $1", [second.try_id]);
    expect(await finish(second.try_id!, false)).toBe(false);
  });

  it("holds every block rule across 4,000 random steps on two addresses", async () => {
    let seed = 0x5eed2026;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)]!;
    const blockUntil = (times: number[], at: number) => {
      const recent = times.filter((time) => at - time < 1800).sort((a, b) => a - b);
      let max = -Infinity;
      for (let i = 9; i < recent.length; i++) {
        if (recent[i]! - recent[i - 9]! < 900) max = Math.max(max, recent[i]! + 900);
      }
      return max;
    };

    // The database reads a clock that only this test moves. With its own clock, the seconds that pass on a slow machine
    // would shift the limits away from those of the model.
    await db.query("create schema test_clock");
    await db.query("create table test_clock.moment as select pg_catalog.clock_timestamp() as now");
    await db.query("create function test_clock.clock_timestamp() returns timestamptz language sql as 'select now from test_clock.moment'");
    const timed = ["begin_password_try(text)", "finish_password_try(bigint, boolean, uuid)"];
    for (const name of timed) await db.query(`alter function ${name} set search_path = test_clock, public, pg_catalog`);
    onTestFinished(async () => {
      for (const name of timed) await db.query(`alter function ${name} reset search_path`);
      await db.query("drop schema test_clock cascade");
    });

    const addrs = ["a", "b"] as const;
    let now = 0;
    const pending: { id: string; addr: string; startedAt: number; abandoned: boolean }[] = [];
    const wrongTimes: Record<string, number[]> = { a: [], b: [] };
    const answeredStarts: { addr: string; startedAt: number }[] = [];
    const told = { blocked: 0, wait: 0, go: 0 };

    for (let step = 0; step < 4_000; step++) {
      const roll = rand();
      if (roll < 0.4) {
        const addr = pick(addrs);
        const row = await start(addr);
        const wrongs = wrongTimes[addr]!;
        const activePending = pending.filter((p) => p.addr === addr && now - p.startedAt < 40).map((p) => p.startedAt);
        const wrongBlock = blockUntil(wrongs, now);
        const pendingBlock = blockUntil([...wrongs, ...activePending], now);

        told[row.blocked !== null ? "blocked" : row.must_wait ? "wait" : "go"] += 1;
        if (row.blocked !== null) {
          expect(wrongBlock > now, `step ${step} (${addr} t=${now}): told blocked outside block`).toBe(true);
        } else if (row.must_wait) {
          expect(pendingBlock > now, `step ${step} (${addr} t=${now}): held back with fewer than 10 pending in 15m`).toBe(true);
        } else {
          expect(row.try_id).not.toBeNull();
          expect(wrongBlock > now, `step ${step} (${addr} t=${now}): started inside wrong block`).toBe(false);
          expect(pendingBlock > now, `step ${step} (${addr} t=${now}): started when pending tries could block`).toBe(false);
          pending.push({ id: row.try_id!, addr, startedAt: now, abandoned: false });
        }
      } else if (roll < 0.7 && pending.length > 0) {
        // Mostly one that still counts, sometimes any of them, however old.
        const running = pending.filter((p) => !p.abandoned && now - p.startedAt < 40);
        const item = running.length > 0 && rand() < 0.9 ? pick(running) : pick(pending);
        if (item.abandoned) continue;
        pending.splice(pending.indexOf(item), 1);
        const isWrong = rand() < 0.8;
        const ok = await finish(item.id, isWrong);
        expect(ok, `step ${step} (${item.addr} age=${now - item.startedAt}): only a try under 40 seconds finishes`).toBe(now - item.startedAt < 40);
        if (ok) {
          answeredStarts.push({ addr: item.addr, startedAt: item.startedAt });
          if (isWrong) wrongTimes[item.addr]!.push(item.startedAt);
        }
      } else if (roll < 0.72 && pending.length > 0) {
        pick(pending).abandoned = true;
      } else {
        // Mostly short waits so bursts build up, sometimes long ones so blocks end, and often to just before nine wrong ones leave the 15 minutes.
        const recentWrongs = wrongTimes[pick(addrs)]!.filter((time) => now - time < 890);
        const edge = recentWrongs.length === 9 && rand() < 0.5;
        const jump = edge ? Math.max(1, recentWrongs[0]! + 900 - now - pick([1, 2, 3] as const)) : rand() < 0.06 ? pick([200, 450, 880] as const) : pick([1, 2, 3, 5, 10] as const);
        now += jump;
        await db.query("update test_clock.moment set now = now + make_interval(secs => $1::int)", [jump]);
      }
    }

    // Final model check from wrong tries alone: no try that got an answer started inside a block.
    for (const addr of addrs) {
      const wrongs = wrongTimes[addr]!.sort((a, b) => a - b);
      const blocks: [number, number][] = [];
      for (let i = 9; i < wrongs.length; i++) {
        if (wrongs[i]! - wrongs[i - 9]! < 900) blocks.push([wrongs[i]!, wrongs[i]! + 900]);
      }
      expect(blocks.length, `blocks for ${addr}`).toBeGreaterThan(10);
      for (const started of answeredStarts.filter((s) => s.addr === addr)) {
        const inside = blocks.some(([from, to]) => started.startedAt > from && started.startedAt < to);
        expect(inside, `${addr} try at t=${started.startedAt} started inside a block`).toBe(false);
      }
    }
    // The run is only worth something when everything happened often.
    expect(Math.min(told.blocked, told.wait, told.go, answeredStarts.length), JSON.stringify(told)).toBeGreaterThan(50);
  }, 30_000); // 4,000 steps take about 2 seconds on a Mac and longer on GitHub.

  it("deletes tries older than one day on begin_password_try and on session check", async () => {
    await begin("old-a");
    await age(24 * 60 + 1);
    expect(await tries()).toBe(1);
    await begin("fresh-a");
    expect(await tries()).toBe(1);
    await age(24 * 60 + 1);
    expect(await tries()).toBe(1);
    const cookie = await cookieFor(await version());
    expect((await proxy(ask("/", cookie))).headers.get("x-middleware-next")).toBe("1");
    expect(await tries()).toBe(0);
  });

  it("slows everyone's tries down when many addresses guess", async () => {
    expect([0, 50, 51, 80, 100, 9_999].map(delayFor)).toEqual([0, 0, 100, 3_000, 5_000, 5_000]);
    await db.query("insert into password_tries (address) select 'x' || n from generate_series(1, 79) n");
    const wait = vi.fn(none);
    expect((await tryPassword(db, "new", password, wait)).result).toBe("ok");
    expect(wait).toHaveBeenCalledExactlyOnceWith(3_000);
  });

  it("never reads the whole table when a phone opens a page or tries a password", async () => {
    // Fresh ones, old ones to delete, and left-over ones: each of them once made the database read everything.
    await db.query("insert into password_tries (address, tried_at, wrong) select 'many-' || n, statement_timestamp(), true from generate_series(1, 20000) n");
    await db.query("insert into password_tries (address, tried_at, wrong) select 'old-' || n, statement_timestamp() - interval '25 hours', true from generate_series(1, 400) n");
    await db.query("insert into password_tries (address, tried_at) select 'left-' || n, statement_timestamp() - interval '1 minute' from generate_series(1, 200) n");
    await db.query("analyze password_tries");
    const call = (what: string) => withoutFullScan(`perform ${what}`);
    await call("check_session(v)");
    expect(await tries()).toBe(20_200);
    await call("check_session(v)");
    await call("begin_password_try('brand-new')");
    expect(await tries()).toBe(20_001);
    await db.query("insert into password_tries (address, tried_at, wrong) select 'old-' || n, statement_timestamp() - interval '25 hours', true from generate_series(1, 400) n");
    await call("begin_password_try('another')");
    expect(await tries()).toBe(20_002);
    // The same with thousands that are still being compared.
    await db.query("truncate password_tries");
    await db.query("insert into password_tries (address) select 'many-' || n from generate_series(1, 20000) n");
    await db.query("analyze password_tries");
    await call("begin_password_try('a third')");
  });

  it("clears a flood of old tries at once and by index, also when the database still expects them to be there", async () => {
    // A new database, because one that has answered this before may reuse an older and better plan.
    const own = await testDb();
    const add = (name: string, hours: number, times: number) => own.query("insert into password_tries (address, tried_at, wrong) select $1::text || n, statement_timestamp() - make_interval(hours => $2::int), true from generate_series(1, $3::int) n", [name, hours, times]);
    const left = async () => (await own.query<{ n: number }>("select count(*)::int as n from password_tries"))[0]!.n;
    const call = (what: string, times = 1) => withoutFullScan(`for i in 1..${times} loop perform ${what}; end loop`, own);
    await own.query("select set_password($1)", [hash]);
    await add("old-", 25, 9_000);
    await add("fresh-", 22, 1_000);
    await own.query("analyze password_tries");
    // One visit clears them all, because the next one may be days away.
    await call("check_session(v)");
    expect(await left()).toBe(1_000);
    await call("check_session(v)", 3);
    await call("begin_password_try('new')");
    expect(await left()).toBe(1_001);
  });

  it("makes the next try wait for a slow answer to the tenth, also when that one is just about to run out", async () => {
    for (let i = 0; i < 9; i++) await begin("a");
    const tenth = await start("a");
    await db.query("create function slow() returns trigger language plpgsql as $$ begin perform pg_sleep(1.2); return new; end $$");
    await db.query("create trigger slow before update of wrong on password_tries for each row execute function slow()");
    try {
      await db.query("update password_tries set tried_at = clock_timestamp() - interval '39.6 seconds' where id = $1", [tenth.try_id]);
      const finished = finish(tenth.try_id!, true);
      await new Promise((resolve) => setTimeout(resolve, 700));
      const next = await start("a");
      expect(await finished).toBe(true);
      expect(next.try_id).toBeNull();
      expect(next.blocked).toBeGreaterThan(0);
    } finally {
      await db.query("drop trigger slow on password_tries");
      await db.query("drop function slow()");
    }
  });

  it("does not let an old password in when it changes during the check", async () => {
    const change = async () => void (await db.query("select set_password($1)", [await hashPassword("a new one")]));
    await expect(tryPassword(db, "a", password, change)).rejects.toThrow("could not be finished");
    expect(await tries()).toBe(0);
    expect((await tryPassword(db, "a", "a new one", none)).result).toBe("ok");
  });

  it("lets nobody in while no password is set", async () => {
    await db.query("truncate door");
    await expect(tryPassword(db, "a", "", none)).rejects.toThrow("No password has been set");
  });
});

describe("sessions", () => {
  it("are signed cookies that scripts and other sites cannot use", async () => {
    const cookie = await sessionCookie(await version());
    expect(cookie).toMatch(/; Path=\/; Max-Age=15552000; HttpOnly; SameSite=Lax/);
    expect(await readSession(cookie.slice(cookieName.length + 1).split(";")[0])).toMatchObject({ version: await version() });
  });

  it("refuses changed, foreign, unsigned and expired ones", async () => {
    const v = await version();
    const token = (await cookieFor(v)).slice(cookieName.length + 1);
    const make = (key: string, expires: string) => new SignJWT({ version: v }).setProtectedHeader({ alg: "HS256" }).setJti(crypto.randomUUID()).setExpirationTime(expires).sign(new TextEncoder().encode(key));
    const [head, body] = token.split(".");
    const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${body}.`;
    expect(await readSession(await make("k".repeat(43), "1 day"))).not.toBeNull();
    for (const bad of [undefined, "", "x", `${head}.${body}.`, unsigned, `${token.slice(0, -4)}AAAA`, await make("z".repeat(43), "1 day"), await make("k".repeat(43), "-1 day")]) {
      expect(await readSession(bad)).toBeNull();
    }
  });

  it("does not work without a long key", async () => {
    vi.stubEnv("SESSION_KEY", "short");
    await expect(sessionCookie(await version())).rejects.toThrow("SESSION_KEY");
    await expect(readSession("x")).rejects.toThrow("SESSION_KEY");
    vi.stubEnv("SESSION_KEY", "k".repeat(43));
  });
});

describe("the door (S6.1)", () => {
  const opened = (response: Response) => response.headers.get("x-middleware-next") === "1";
  const pages = ["/", "/phone-check", "/anything/new", "/models/a.onnx", "/password/x", "/PASSWORD", "/_next/image?url=x"];

  it("runs for every address except the compiled page code", () => {
    for (const url of [...pages, "/password", "/api/health", "/api/password", "/_next/data/x/index.json", "/_next/static"]) expect(proxyRuns({ config, nextConfig: {}, url })).toBe(true);
    expect(proxyRuns({ config, nextConfig: {}, url: "/_next/static/chunks/a.js" })).toBe(false);
  });

  it("shows strangers only the password page", async () => {
    for (const page of pages) expect((await proxy(ask(page))).headers.get("location")).toBe(`${site}/password`);
    expect((await proxy(ask("/api/health"))).status).toBe(401);
    expect(opened(await proxy(ask("/password")))).toBe(true);
  });

  it("lets a signed-in phone through, until the password changes", async () => {
    const cookie = await cookieFor(await version());
    for (const page of [...pages, "/api/health"]) expect(opened(await proxy(ask(page, cookie)))).toBe(true);
    await db.query("select set_password($1)", [hash]);
    for (const page of pages) expect((await proxy(ask(page, cookie))).status).toBe(307);
  });

  it("stays shut when the database or the key is missing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cookie = await cookieFor(await version());
    state.db = undefined;
    const answer = await proxy(ask("/", cookie));
    expect([answer.status, await answer.json()]).toEqual([503, { error: "unavailable" }]);
    vi.stubEnv("SESSION_KEY", "");
    for (const path of ["/", "/api/health"]) expect((await proxy(ask(path, cookie))).status).toBe(503);
    vi.stubEnv("SESSION_KEY", "k".repeat(43));
    expect(log.mock.calls.map((call) => call.join(" "))).toEqual([expect.stringContaining("DATABASE_URL is missing"), ...Array(2).fill(expect.stringContaining("SESSION_KEY is missing"))]);
    log.mockRestore();
  });

  it("clears old tries on the password page too, and opens it without a database", async () => {
    const cookie = await cookieFor(await version());
    await db.query("insert into password_tries (address, tried_at, wrong) values ('old', now() - interval '25 hours', true)");
    expect(opened(await proxy(ask("/password")))).toBe(true);
    expect(await tries()).toBe(1);
    expect(opened(await proxy(ask("/password", cookie)))).toBe(true);
    expect(await tries()).toBe(0);
    state.db = undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(opened(await proxy(ask("/password", cookie)))).toBe(true);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("lets phone check, models and runtime through only on preview copies, without key or database", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const previewPaths = ["/phone-check", "/models/a.onnx", "/models/sub/b.bin", "/runtime/ort.wasm"];
    const closedPaths = ["/", "/api/health", "/phone-check/extra", "/models", "/models-x", "/runtime", "/runtime-x"];
    const previousEnv = process.env.VERCEL_ENV;
    try {
      vi.stubEnv("VERCEL_ENV", "preview");
      vi.stubEnv("SESSION_KEY", "");
      state.db = undefined;
      for (const path of previewPaths) expect(opened(await proxy(ask(path)))).toBe(true);
      for (const path of closedPaths) expect((await proxy(ask(path))).status).toBe(503);
      // Everywhere else nothing changes.
      vi.stubEnv("VERCEL_ENV", "production");
      vi.stubEnv("SESSION_KEY", "k".repeat(43));
      state.db = db;
      for (const path of previewPaths) expect((await proxy(ask(path))).headers.get("location")).toBe(`${site}/password`);
    } finally {
      vi.stubEnv("VERCEL_ENV", previousEnv ?? "");
      vi.stubEnv("SESSION_KEY", "k".repeat(43));
      log.mockRestore();
    }
  });
});

describe("every server route", () => {
  const files = import.meta.glob<Record<string, unknown>>("../src/app/**/route.{ts,tsx,js,jsx,mjs}");
  const routes = Object.keys(files).filter((file) => file !== "../src/app/api/password/route.ts");
  const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

  it("is found by this test", () => expect(routes).toContain("../src/app/api/health/route.ts"));

  it.each(routes)("%s refuses strangers and old sessions by itself", async (file) => {
    const route = await files[file]!();
    const handlers = methods.filter((method) => typeof route[method] === "function");
    expect(handlers.length).toBeGreaterThan(0);
    const old = await cookieFor(await version());
    await db.query("select set_password($1)", [hash]);
    for (const method of handlers) {
      for (const cookie of [undefined, old]) {
        const request = new NextRequest(site, { method, headers: { origin: site, host: "pricey.example", ...(cookie && { cookie }) } });
        expect((await (route[method] as (r: NextRequest) => Promise<Response>)(request)).status).toBe(401);
      }
    }
  });
});

describe("the password form", () => {
  const send = (value: string | null, headers: Record<string, string> = {}) => {
    const body = new URLSearchParams(value === null ? {} : { password: value }).toString();
    return POST(new NextRequest(`${site}/api/password`, { method: "POST", body, headers: { origin: site, host: "pricey.example", "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), ...headers } }));
  };

  it("signs a phone in with the right password", async () => {
    const response = await send(password);
    expect([response.status, response.headers.get("location")]).toEqual([303, "/"]);
    const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
    expect((await proxy(ask("/", cookie))).headers.get("x-middleware-next")).toBe("1");
  });

  it("says when it is wrong, blocked or not working, and gives no cookie", async () => {
    const where = async (response: Response) => (expect(response.headers.get("set-cookie")).toBeNull(), response.headers.get("location"));
    expect(await where(await send("wrong"))).toBe("/password?problem=wrong");
    expect(await where(await send(null))).toBe("/password?problem=wrong");
    for (let i = 0; i < 9; i++) await begin("local");
    expect(await where(await send(password))).toBe("/password?problem=blocked&minutes=15");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.db = undefined;
    expect(await where(await send(password))).toBe("/password?problem=down");
    expect(log.mock.calls.map((call) => call.join(" "))).toEqual(["The door stays shut: DATABASE_URL is missing"]);
    log.mockRestore();
  });

  it("refuses other sites and huge forms without counting a try", async () => {
    for (const origin of ["https://evil.example", "http://pricey.example", "https://pricey.example:8443", "null", ""]) expect((await send("wrong", { origin })).status).toBe(403);
    expect((await send("wrong", { "content-length": "5000" })).status).toBe(413);
    expect(await tries()).toBe(0);
  });
});

describe("addressOf", () => {
  const from = (value: string | null, env: Record<string, string> = { VERCEL: "1" }) => addressOf(new Headers({ "x-forwarded-for": "6.6.6.6", ...(value !== null && { "x-vercel-forwarded-for": value }) }), env);

  it.each([
    ["203.0.113.9", "203.0.113.9"], ["::ffff:203.0.113.9", "203.0.113.9"],
    ["::ffff:c000:201", "192.0.2.1"], ["0000:0000:0000:0000:0000:ffff:c000:0201", "192.0.2.1"], ["::FFFF:C000:0201", "192.0.2.1"],
    ["0:0:0:0:0:FFFF:192.0.2.1", "192.0.2.1"],
    [null, "unknown"], ["not an address", "unknown"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"], ["2001:DB8:1:2::9", "2001:db8:1:2::/64"], ["2001:0db8:0001:0002::", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"], ["::1", "0:0:0:0::/64"],
  ])("reads %j as %j", (value, address) => expect(from(value)).toBe(address));

  it("trusts the header only on Vercel", () => expect(from("203.0.113.9", {})).toBe("local"));
});
