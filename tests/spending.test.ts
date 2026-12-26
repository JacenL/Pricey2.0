import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { HELD, NotCharged, paidCall } from "@/server/spending";
import { testDb } from "./test-db";

let db: Db;
beforeAll(async () => { db = await testDb(); });
const limits = (day: number, total: number, calls = 100) =>
  db.query("update budget set day_limit = $1, total_limit = $2, phone_calls = $3, spent_total = 0, spent_today = 0, day = (clock_timestamp() at time zone 'utc')::date", [day, total, calls]);
beforeEach(async () => {
  await db.query("truncate spending cascade");
  await limits(1_000, 10_000);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const phone = randomUUID();
const run = vi.fn(async (): Promise<{ answer: string; cost: number }> => ({ answer: "Acme One", cost: 40 }));
beforeEach(() => { run.mockReset().mockResolvedValue({ answer: "Acme One", cost: 40 }); });
/** What the server still has to finish after its answer. */
const unfinished: Promise<unknown>[] = [];
const later = (work: Promise<unknown>) => { unfinished.push(work); };
const ask = (change: Partial<Parameters<typeof paidCall<string>>[1]> = {}) =>
  paidCall(db, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run, later, ...change });
const spent = async () => (await db.query<{ total: number; today: number }>("select spent_total::int as total, spent_today::int as today from budget"))[0]!;
const yesterday = async () => {
  await db.query("update budget set day = day - 1");
  await db.query("update spending set day = day - 1, started_at = started_at - interval '1 day'");
  await db.query("update paid_requests set asked_at = asked_at - interval '1 day'");
};

describe("the spending limit (S6.3)", () => {
  it("starts at nothing, so no call can be made before the lead sets the limits", async () => {
    const fresh = await testDb();
    expect(await paidCall(fresh, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 1, seconds: 5, run, later })).toEqual({ state: "phone limit" });
    await fresh.query("update budget set phone_calls = 5");
    expect(await paidCall(fresh, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 1, seconds: 5, run, later })).toEqual({ state: "paused" });
    expect(run).not.toHaveBeenCalled();
  });

  it("counts the most a call can cost first, and the real cost afterwards", async () => {
    let during;
    run.mockImplementation(async () => { during = await spent(); return { answer: "One", cost: 39.2 }; });
    expect(await ask()).toEqual({ state: "finished", answer: "One" });
    expect(during).toEqual({ total: 100, today: 100 });
    expect(await spent()).toEqual({ total: 40, today: 40 });
    expect(await db.query("select service, model, reserved::int, cost::int from spending")).toEqual([{ service: "closer look", model: "made-up", reserved: 100, cost: 40 }]);
  });

  it.each([["day", 100, 10_000], ["total", 10_000, 100]])("lets exactly one of many taps at once take the last of the %s", async (_, day, total) => {
    await limits(day, total);
    let release = () => {};
    const open = new Promise<void>((resolve) => { release = resolve; });
    run.mockImplementation(async () => { await open; return { answer: "One", cost: 100 }; });
    const taps = Array.from({ length: 12 }, () => ask({ session: randomUUID() }));
    await vi.waitFor(async () => expect(await db.query("select id from spending")).toHaveLength(1));
    release();
    const states = (await Promise.all(taps)).map((result) => result.state).sort();
    expect(states).toEqual(["finished", ...Array.from({ length: 11 }, () => "paused")]);
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it("undoes a lost reservation before it answers, or hands the rest to the server", async () => {
    await limits(100, 100, 1);
    for (const failures of [0, 1, 2]) {
      const request = randomUUID();
      let undos = 0;
      unfinished.length = 0;
      const losing: Db = { query: (async (text: string, params?: unknown[]) => {
        if (text.includes("undo_paid_call") && ++undos <= failures) throw new Error("the connection was lost");
        const rows = await db.query(text, params);
        if (text.includes("begin_paid_call")) throw new Error("the reply was lost");
        return rows;
      }) as Db["query"] };
      await expect(paidCall(losing, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 5, run, later })).rejects.toThrow("the reply was lost");
      expect(unfinished).toHaveLength(failures ? 1 : 0);
      expect((await spent()).total).toBe(failures ? 100 : 0);
      await Promise.all(unfinished);
      expect(await spent()).toEqual({ total: 0, today: 0 });
      expect(await db.query("select sum(calls)::int as calls from paid_requests")).toEqual([{ calls: 0 }]);
    }
    expect(run).not.toHaveBeenCalled();
  }, 20_000);

  it("never reserves for the same try again once it was undone, but does for a new one", async () => {
    const [key, first, second] = ["a".repeat(64), randomUUID(), randomUUID()];
    const begin = async (id: string) => (await db.query<{ state: string }>("select state from begin_paid_call($1, $2, 'closer look', 'made-up', 100, 5, $3)", [key, phone, id]))[0]!.state;
    expect(await begin(first)).toBe("go");
    await db.query("select undo_paid_call($1, $2)", [key, first]);
    expect(await begin(first)).toBe("lost");
    expect(await spent()).toEqual({ total: 0, today: 0 });
    expect(await begin(second)).toBe("go");
    expect(await spent()).toEqual({ total: 100, today: 100 });
    await db.query("select undo_paid_call($1, $2)", [key, first]);
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it("starts no day a second time when the clock of the database goes back over midnight", async () => {
    await limits(100, 1_000, 2);
    run.mockResolvedValue({ answer: "One", cost: 100 });
    // The day in the books is one that the clock has not reached again: it was after midnight, and now it is before it.
    await db.query("update budget set day = day + 1");
    expect((await ask()).state).toBe("finished");
    expect((await ask()).state).toBe("paused");
    expect(await spent()).toEqual({ total: 100, today: 100 });
    expect(await db.query("select (b.day = s.day and b.day > (clock_timestamp() at time zone 'utc')::date) as same from budget b, spending s")).toEqual([{ same: true }]);
    // The phone's calls of that day count on as well.
    await db.query("update budget set day_limit = 1000");
    expect((await ask()).state).toBe("finished");
    expect((await ask()).state).toBe("phone limit");
  });

  it("starts a new day at midnight UTC, but never a new total", async () => {
    await limits(100, 250);
    run.mockResolvedValue({ answer: "One", cost: 100 });
    expect([(await ask()).state, (await ask()).state]).toEqual(["finished", "paused"]);
    await yesterday();
    expect([(await ask()).state, (await ask()).state]).toEqual(["finished", "paused"]);
    await yesterday();
    expect((await ask()).state).toBe("paused");
    expect(await spent()).toEqual({ total: 200, today: 100 });
  });

  it("gives nothing back to today for a call that began yesterday", async () => {
    run.mockImplementationOnce(async () => {
      await yesterday();
      expect((await ask()).state).toBe("finished");
      return { answer: "Late", cost: 10 };
    });
    await ask();
    expect(await spent()).toEqual({ total: 50, today: 40 });
  });

  it("gives nothing back to today for a call that was reserved just before midnight and written down just after", async () => {
    await limits(100, 10_000);
    run.mockImplementationOnce(async () => {
      await db.query("update budget set day = day - 1");
      await db.query("update spending set day = day - 1"); // started_at is already today
      expect((await ask({ most: 100, run: async () => ({ answer: "New day", cost: 100 }) })).state).toBe("finished");
      return { answer: "Late", cost: 0 };
    });
    await ask();
    expect(await spent()).toEqual({ total: 100, today: 100 });
    expect((await ask()).state).toBe("paused");
  });

  it("does not count yesterday's calls of a request that is tried again today", async () => {
    await limits(1_000, 10_000, 2);
    const request = randomUUID();
    run.mockRejectedValueOnce(new NotCharged("refused"));
    expect((await ask({ request })).state).toBe("failed");
    await yesterday();
    expect([(await ask({ request })).state, (await ask()).state, (await ask()).state]).toEqual(["finished", "finished", "phone limit"]);
  });

  it("limits the calls of one phone in a day, whatever they cost", async () => {
    await limits(1_000, 10_000, 2);
    expect([(await ask()).state, (await ask()).state, (await ask()).state]).toEqual(["finished", "finished", "phone limit"]);
    expect((await ask({ session: randomUUID() })).state).toBe("finished");
    await yesterday();
    expect((await ask()).state).toBe("finished");
  });

  it.each([0, -1, NaN, Infinity, 301])("refuses a time limit of %s seconds before anything is reserved", async (seconds) => {
    await expect(ask({ seconds })).rejects.toThrow("time limit");
    expect(run).not.toHaveBeenCalled();
    expect(await spent()).toEqual({ total: 0, today: 0 });
  });

  it.each([1.001, 0.0301, 2.3])("makes the call with a time limit of %s seconds", async (seconds) => {
    expect((await ask({ seconds })).state).toBe("finished");
  });

  it.each([0, -1, 1.5, NaN, Infinity])("refuses a highest cost of %s", async (most) => {
    await expect(ask({ most })).rejects.toThrow("highest cost");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("asking again (S3.8)", () => {
  it("gives the finished answer again and pays nothing", async () => {
    const request = randomUUID();
    const first = await ask({ request });
    await limits(0, 0, 0);
    expect(await ask({ request })).toEqual(first);
    expect(run).toHaveBeenCalledOnce();
  });

  it("does not start a second call while the first is running", async () => {
    const request = randomUUID();
    run.mockImplementation(async () => {
      expect(await ask({ request })).toEqual({ state: "busy" });
      return { answer: "One", cost: 40 };
    });
    expect((await ask({ request })).state).toBe("finished");
    expect(run).toHaveBeenCalledOnce();
  });

  /** A database that loses what `lose` picks, before it arrives or on the way back. */
  const losing = (lose: (text: string) => "before" | "after" | false): Db => ({
    query: (async (text: string, params?: unknown[]) => {
      const lost = lose(text);
      if (lost === "before") throw new Error("gone");
      const rows = await db.query(text, params);
      if (lost) throw new Error("gone");
      return rows;
    }) as Db["query"],
  });
  const over = () => db.query("update paid_requests set busy_until = clock_timestamp() - interval '1 second'");

  it("never pays again for a call whose end could not be written down", async () => {
    const request = randomUUID();
    const tap = { session: phone, request, service: "closer look" as const, model: "made-up", most: 100, seconds: 5, run, later };
    expect(await paidCall(losing((text) => text.includes("finish_paid_call") && "before"), tap)).toEqual({ state: "finished", answer: "Acme One" });
    expect(await ask({ request })).toEqual({ state: "busy" });
    await over();
    expect(await ask({ request })).toEqual({ state: "lost" });
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it("tries to write down the end again, also when only the reply was lost", async () => {
    for (const when of ["before", "after"] as const) {
      const request = randomUUID();
      let first = true;
      const flaky = losing((text) => { const lost = first && text.includes("finish_paid_call"); if (lost) first = false; return lost && when; });
      await paidCall(flaky, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 5, run, later });
      expect(await ask({ request })).toEqual({ state: "finished", answer: "Acme One" });
    }
    expect(run).toHaveBeenCalledTimes(2);
    expect(await spent()).toEqual({ total: 80, today: 80 });
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([["nothing", undefined], ["a number too large to write down", 1n]])("never pays again for an answer that could not be saved (%s)", async (_, answer) => {
    const request = randomUUID();
    run.mockResolvedValue({ answer: answer as unknown as string, cost: 40 });
    await ask({ request });
    expect(await ask({ request })).toEqual({ state: "lost" });
    expect(run).toHaveBeenCalledOnce();
  });

  it("keeps an answer that comes just after the time limit", async () => {
    const request = randomUUID();
    run.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ answer: "Late", cost: 40 }), 100)));
    expect(await ask({ request, seconds: 0.05 })).toEqual({ state: "finished", answer: "Late" });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Late" });
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });

  it("does not make a second call while a stopped one may still answer, and keeps that answer when it comes", async () => {
    const request = randomUUID();
    let answer: (result: { answer: string; cost: number }) => void = () => {};
    run.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    expect(await ask({ request, seconds: 0.05 })).toEqual({ state: "failed" });
    expect(await ask({ request })).toEqual({ state: "busy" });
    await over();
    expect(await ask({ request })).toEqual({ state: "lost" });
    expect(await spent()).toEqual({ total: 100, today: 100 });
    answer({ answer: "Very late", cost: 40 });
    await vi.waitFor(async () => expect(await ask({ request })).toEqual({ state: "finished", answer: "Very late" }));
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });

  it("may be made again when a stopped call ends with an error much later", async () => {
    const request = randomUUID();
    let fail: (error: Error) => void = () => {};
    run.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    expect(await ask({ request, seconds: 0.05 })).toEqual({ state: "failed" });
    fail(new Error("gone at last"));
    await vi.waitFor(async () => expect((await ask({ request })).state).toBe("finished"));
    expect(await spent()).toEqual({ total: 140, today: 140 });
  });

  it("gives the answer when the database hangs while the end is written down", async () => {
    const hanging: Db = { query: ((text: string, params?: unknown[]) => (text.includes("finish_paid_call") ? new Promise(() => {}) : db.query(text, params))) as Db["query"] };
    const start = Date.now();
    expect(await paidCall(hanging, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 0.05, run, later })).toEqual({ state: "finished", answer: "Acme One" });
    expect(Date.now() - start).toBeLessThan(6_000);
  }, 10_000);

  it("says busy, never lost, until the slowest call is written down, so nobody taps again and pays twice", async () => {
    const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const request = randomUUID();
    const held: unknown[] = [];
    let writes = 0;
    let third = () => {};
    const thirdWrite = new Promise<void>((resolve) => { third = resolve; });
    // It starts as late as it may, answers in the grace time, and only the third try to write that down works, slowly.
    const slowest: Db = { query: (async (text: string, params?: unknown[]) => {
      if (text.includes("begin_paid_call")) { held.push(params?.[5]); const rows = await db.query(text, params); await wait(4_700); return rows; }
      if (text.includes("finish_paid_call")) {
        if (++writes < 3) return new Promise(() => {});
        third();
        await wait(1_000);
      }
      return db.query(text, params);
    }) as Db["query"] };
    run.mockImplementation(async () => { await wait(2_700); return { answer: "Acme One", cost: 40 }; });
    const first = paidCall(slowest, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later });
    await thirdWrite;
    expect(await ask({ request })).toEqual({ state: "busy" });
    expect(await first).toEqual({ state: "finished", answer: "Acme One" });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Acme One" });
    expect(run).toHaveBeenCalledOnce();
    // A late start (5 s), the grace time (2 s), and three tries to write with their pauses (5 s), and never less.
    expect(held).toEqual([1 + HELD]);
    expect(HELD).toBeGreaterThanOrEqual(5 + 2 + 5);
  }, 30_000);

  it("saves the answer also when the lead tried to fill in the cost before it came", async () => {
    const request = randomUUID();
    run.mockImplementation(async () => {
      await expect(db.query("select finish_paid_call(id, 25) from spending")).rejects.toThrow("may still answer");
      return { answer: "One", cost: 40 };
    });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "One" });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "One" });
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 40, today: 40 });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("gives exactly the same the first time and every time after", async () => {
    const request = randomUUID();
    run.mockResolvedValue({ answer: { on: new Date(0), left: undefined, size: NaN, name: "One" } as unknown as string, cost: 40 });
    const first = await ask({ request });
    expect(first).toStrictEqual({ state: "finished", answer: { on: "1970-01-01T00:00:00.000Z", size: null, name: "One" } });
    expect(await ask({ request })).toStrictEqual(first);
  });

  it("makes one call for one tap, also when the first reservation arrives very late", async () => {
    const request = randomUUID();
    let arrive = () => {};
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    let held = false;
    const slow: Db = { query: (async (text: string, params?: unknown[]) => {
      const rows = await db.query(text, params);
      if (text.includes("begin_paid_call")) { held = true; await late; }
      return rows;
    }) as Db["query"] };
    const first = paidCall(slow, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later });
    await vi.waitFor(() => expect(held).toBe(true));
    await over();
    expect(await ask({ request })).toEqual({ state: "lost" });
    arrive();
    expect((await first).state).toBe("finished");
    expect(run).toHaveBeenCalledOnce();
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Acme One" });
  });

  it.each(["the clock that never goes back", "the clock of the day"])("makes no call when the reservation took too long by %s, and gives it back", async (which) => {
    const request = randomUUID();
    const [target, start] = which === "the clock of the day" ? [Date, Date.now()] as const : [performance, performance.now()] as const;
    const clock = vi.spyOn(target as { now: () => number }, "now");
    const slow: Db = { query: (async (text: string, params?: unknown[]) => {
      const rows = await db.query(text, params);
      if (text.includes("begin_paid_call")) clock.mockReturnValue(start + 60_000);
      return rows;
    }) as Db["query"] };
    try {
      expect(await paidCall(slow, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later })).toEqual({ state: "failed" });
    } finally {
      clock.mockRestore();
    }
    expect(run).not.toHaveBeenCalled();
    expect(await spent()).toEqual({ total: 0, today: 0 });
    expect((await ask({ request })).state).toBe("finished"); // nothing was paid for, so it may be asked again
  });

  it("takes nothing from the phone's calls of the day when the reservation came too late to make a call", async () => {
    await limits(1_000, 10_000, 1);
    const request = randomUUID();
    const start = performance.now();
    const clock = vi.spyOn(performance, "now");
    const slow: Db = { query: (async (text: string, params?: unknown[]) => {
      const rows = await db.query(text, params);
      if (text.includes("begin_paid_call")) clock.mockReturnValue(start + 6_000);
      return rows;
    }) as Db["query"] };
    try {
      expect((await paidCall(slow, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later })).state).toBe("failed");
    } finally {
      clock.mockRestore();
    }
    expect((await ask({ request })).state).toBe("finished");
    expect((await ask()).state).toBe("phone limit");
    expect(run).toHaveBeenCalledOnce();
  });

  it("does not wait for a reservation that hangs, and gives it back when it comes after all", async () => {
    const request = randomUUID();
    let arrive = () => {};
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    const hanging: Db = { query: (async (text: string, params?: unknown[]) => {
      const rows = await db.query(text, params);
      if (text.includes("begin_paid_call")) await late;
      return rows;
    }) as Db["query"] };
    const start = performance.now();
    expect(await paidCall(hanging, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 0.05, run, later })).toEqual({ state: "failed" });
    expect(performance.now() - start).toBeLessThan(6_000);
    await vi.waitFor(async () => expect(await spent()).toEqual({ total: 0, today: 0 }));
    arrive();
    expect(run).not.toHaveBeenCalled();
    expect((await ask({ request })).state).toBe("finished");
    expect(run).toHaveBeenCalledOnce();
  }, 10_000);

  it("lets nobody settle a call by hand while it may still answer, so its money is never given to another", async () => {
    await limits(100, 100);
    let answer: (result: { answer: string; cost: number }) => void = () => {};
    run.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    expect((await ask({ seconds: 0.05 })).state).toBe("failed");
    await over();
    await expect(db.query("select finish_paid_call(id, 0) from spending")).rejects.toThrow("may still answer");
    expect((await ask()).state).toBe("paused");
    answer({ answer: "Very late", cost: 90 });
    await vi.waitFor(async () => expect(await spent()).toEqual({ total: 90, today: 90 }));
    expect((await ask()).state).toBe("paused");
    await expect(db.query("select finish_paid_call(id, 0) from spending")).rejects.toThrow("already known");
  });

  it("never gives an answer to another phone, another request or another service", async () => {
    const request = randomUUID();
    await ask({ request });
    run.mockResolvedValue({ answer: "Other", cost: 40 });
    for (const change of [{ request, session: randomUUID() }, { request: randomUUID() }, { request, service: "price search" as const }]) {
      expect(await ask(change)).toEqual({ state: "finished", answer: "Other" });
    }
  });

  it("keeps the answer unreadable in the database (S5.5)", async () => {
    const request = randomUUID();
    // Long enough that random bytes never spell it by accident.
    run.mockResolvedValueOnce({ answer: "Acme Rocket Skates, second edition", cost: 40 });
    await ask({ request });
    const [row] = await db.query<{ text: string }>("select row_to_json(q)::text || encode(answer, 'escape') as text from paid_requests q");
    expect(row!.text).not.toMatch(/Rocket|Skates|edition/);
    expect(row!.text).not.toContain(request);
  });
});

describe("when a call goes wrong", () => {
  it("counts the whole reservation when it is stopped after the service accepted it, and does not repeat it", async () => {
    const request = randomUUID();
    let stopped = false;
    run.mockImplementation(((signal: AbortSignal) => new Promise((_, reject) => signal.addEventListener("abort", () => { stopped = true; reject(signal.reason); }))) as unknown as typeof run);
    expect(await ask({ request, seconds: 0.05 })).toEqual({ state: "failed" });
    expect([stopped, run.mock.calls.length]).toEqual([true, 1]);
    expect(await spent()).toEqual({ total: 100, today: 100 });

    run.mockResolvedValue({ answer: "One", cost: 40 });
    expect((await ask({ request })).state).toBe("finished"); // the person asked again: a new reservation
    expect(await spent()).toEqual({ total: 140, today: 140 });
  });

  it("gives the money back only when the call certainly cost nothing", async () => {
    run.mockRejectedValueOnce(new NotCharged("refused")).mockRejectedValueOnce(new Error("connection lost"));
    expect(await ask()).toEqual({ state: "failed" });
    expect(await spent()).toEqual({ total: 0, today: 0 });
    expect(await ask()).toEqual({ state: "failed" });
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it("lets the lead fill in an unknown cost once", async () => {
    run.mockRejectedValueOnce(new Error("connection lost"));
    await ask();
    await db.query("select finish_paid_call(id, 25) from spending");
    expect(await spent()).toEqual({ total: 25, today: 25 });
    await expect(db.query("select finish_paid_call(id, 0) from spending")).rejects.toThrow("already known");
  });

  it("lets the lead fill in the cost of a lost call a day later, when no answer can come any more", async () => {
    run.mockImplementationOnce(() => new Promise(() => {}));
    expect((await ask({ seconds: 0.05 })).state).toBe("failed");
    await db.query("update paid_requests set busy_until = clock_timestamp() - interval '1 second'");
    await expect(db.query("select finish_paid_call(id, 25) from spending")).rejects.toThrow("may still answer");
    await db.query("update paid_requests set asked_at = asked_at - interval '25 hours'");
    await db.query("select finish_paid_call(id, 25) from spending");
    expect(await spent()).toEqual({ total: 25, today: 25 });
  });

  it("does not let the lead's later cost turn a failed call into a lost one, or the other way round", async () => {
    const request = randomUUID();
    run.mockRejectedValueOnce(new Error("connection lost"));
    await ask({ request });
    await db.query("select finish_paid_call(id, 25) from spending");
    expect((await ask({ request })).state).toBe("finished");
  });

  it("counts a call in full when the service answers with something unreadable", async () => {
    run.mockResolvedValueOnce(undefined as unknown as { answer: string; cost: number });
    const request = randomUUID();
    expect((await ask({ request })).state).toBe("lost");
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it("counts a cost above the reservation in full, and an unreadable cost as the reservation", async () => {
    run.mockResolvedValueOnce({ answer: "One", cost: 130 }).mockResolvedValueOnce({ answer: "Two", cost: NaN });
    await ask();
    expect(await spent()).toEqual({ total: 130, today: 130 });
    expect(await ask()).toEqual({ state: "finished", answer: "Two" });
    expect(await spent()).toEqual({ total: 230, today: 230 });
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it.each([null, undefined, "", "5", true, [], [3], {}, { toString: null }, -1, -0.5, NaN, Infinity] as unknown[])("never takes %j for a cost: the whole reservation stays, and the lead can still fill it in", async (cost) => {
    await limits(100, 100);
    run.mockResolvedValueOnce({ answer: "One", cost: cost as number });
    expect(await ask()).toEqual({ state: "finished", answer: "One" });
    expect(await spent()).toEqual({ total: 100, today: 100 });
    expect((await ask()).state).toBe("paused");
    expect(await db.query("select cost from spending")).toEqual([{ cost: null }]);
    await db.query("select finish_paid_call(id, 40) from spending");
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });

  it("counts a finite cost too large for bigint as unknown, keeps the reservation, and saves the answer", async () => {
    const request = randomUUID();
    run.mockResolvedValueOnce({ answer: "Huge", cost: 1e20 });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Huge" });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Huge" });
    expect(await spent()).toEqual({ total: 100, today: 100 });
    expect(run).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
  });

  it("gives the reservation and the phone's call back when the reply to begin_paid_call is lost", async () => {
    await limits(1_000, 10_000, 1);
    const request = randomUUID();
    const real = db.query;
    let first = true;
    const broken: Db = {
      query: (async (text: string, params?: unknown[]) => {
        const rows = await real(text, params);
        if (first && text.includes("begin_paid_call")) {
          first = false;
          throw new Error("connection lost");
        }
        return rows;
      }) as Db["query"],
    };
    await expect(paidCall(broken, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 5, run, later })).rejects.toThrow("connection lost");
    await vi.waitFor(async () => expect(await spent()).toEqual({ total: 0, today: 0 }));
    expect(run).not.toHaveBeenCalled();
    expect((await ask({ request })).state).toBe("finished");
    expect((await ask()).state).toBe("phone limit");
    expect(run).toHaveBeenCalledOnce();
  });

  it("stops a late begin_paid_call that commits after undo_paid_call ran", async () => {
    await db.query("delete from undone_paid_tries"); // the marks of the tests before
    const request = randomUUID();
    let arrive = () => {};
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    const delayed: Db = {
      query: (async (text: string, params?: unknown[]) => {
        if (text.includes("begin_paid_call")) await late;
        return db.query(text, params);
      }) as Db["query"],
    };
    const start = performance.now();
    expect(await paidCall(delayed, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later })).toEqual({ state: "failed" });
    expect(performance.now() - start).toBeLessThan(6_000);
    await vi.waitFor(async () => expect(await db.query("select 1 from undone_paid_tries")).toHaveLength(1));
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await spent()).toEqual({ total: 0, today: 0 });
    expect(run).not.toHaveBeenCalled();
    expect((await ask({ request })).state).toBe("finished");
    expect(run).toHaveBeenCalledOnce();
  }, 10_000);

  it("still gives the answer when the database is gone afterwards, and keeps the reservation", async () => {
    const real = db.query;
    const flaky: Db = { query: ((text: string, params?: unknown[]) => (text.includes("finish_paid_call") ? Promise.reject(new Error("gone")) : real(text, params))) as Db["query"] };
    expect(await paidCall(flaky, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run, later })).toEqual({ state: "finished", answer: "Acme One" });
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it.each([["nothing", undefined], ["a number too large to write down", 1n]])("returns lost for an answer that cannot be saved (%s), and counts its real cost", async (_, answer) => {
    run.mockResolvedValue({ answer: answer as unknown as string, cost: 40 });
    expect(await ask()).toEqual({ state: "lost" });
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });

  it("makes no call when the database is gone before", async () => {
    await expect(paidCall({ query: () => Promise.reject(new Error("gone")) }, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run, later })).rejects.toThrow("gone");
    expect(run).not.toHaveBeenCalled();
  });

  it("holds every spending rule across 320 seeded random rounds of 40 steps", async () => {
    let seed = 0x5eed2026;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)]!;

    const modelDb = await testDb();
    await modelDb.query("create schema spend_clock");
    await modelDb.query("create table spend_clock.moment as select pg_catalog.clock_timestamp() as now");
    await modelDb.query("create function spend_clock.clock_timestamp() returns timestamptz language sql as 'select now from spend_clock.moment'");
    const timed = [
      "begin_paid_call(text, uuid, text, text, bigint, integer, uuid)",
      "finish_paid_call(bigint, bigint, boolean, bytea)",
      "undo_paid_call(text, uuid)",
    ];
    for (const fn of timed) await modelDb.query(`alter function ${fn} set search_path = spend_clock, public, pg_catalog`);

    const phones = [randomUUID(), randomUUID(), randomUUID()] as const;
    const requests = Array.from({ length: 6 }, (_, i) => ({
      key: i.toString(16).padStart(64, "0"),
      phone: phones[i % 3]!,
    }));
    const dayLimit = 300;
    const totalLimit = 1_200;
    const phoneCallsLimit = 4;

    type TryRec = {
      req: (typeof requests)[number];
      tryId: string;
      most: number;
      phase: "delayed-begin" | "awaiting-reply" | "running" | "ended" | "never-ends" | "undone-pending" | "done";
      callId: string | null;
      day: string | null;
      undone: boolean;
      undoRequested: boolean;
      neverMade: boolean;
    };

    const getClockDay = async () =>
      (await modelDb.query<{ d: string }>("select (now at time zone 'utc')::date::text as d from spend_clock.moment"))[0]!.d;

    const stats = { begins: 0, lateBegins: 0, undos: 0, finishes: 0, notCharged: 0, fails: 0, neverEnds: 0, handSettles: 0, midnights: 0 };

    for (let round = 0; round < 320; round++) {
      await modelDb.query("truncate spending, undone_paid_tries cascade");
      await modelDb.query(
        "update budget set day_limit = $1, total_limit = $2, phone_calls = $3, spent_total = 0, spent_today = 0, day = (now at time zone 'utc')::date from spend_clock.moment",
        [dayLimit, totalLimit, phoneCallsLimit],
      );

      const tries: TryRec[] = [];
      const savedAnswer = new Map<string, string>();
      const finishedOrLost = new Set<string>();
      const callsByReqDay = new Map<string, number>(); // `${req.key}:${day}` -> count
      let today = await getClockDay();

      const addCalls = (key: string, day: string, delta: number) => {
        const k = `${key}:${day}`;
        callsByReqDay.set(k, (callsByReqDay.get(k) ?? 0) + delta);
      };

      const checkInvariants = async (label: string) => {
        const [b] = await modelDb.query<{ total: number; today: number; day: string }>(
          "select spent_total::int as total, spent_today::int as today, day::text as day from budget",
        );
        const [sums] = await modelDb.query<{ total: number; budget_day: number }>(
          "select coalesce(sum(coalesce(cost, reserved)), 0)::int as total, coalesce(sum(case when day = $1::date then coalesce(cost, reserved) else 0 end), 0)::int as budget_day from spending",
          [b!.day],
        );
        expect(b!.total, `${label}: spent_total`).toBe(sums!.total);
        // Right after midnight before any begin_paid_call, budget.day is still yesterday and spent_today matches budget.day.
        expect(b!.today, `${label}: spent_today for budget.day`).toBe(sums!.budget_day);

        // Rule 4: a call that was never made leaves no money taken once its undo has run.
        const neverMadeIds = tries.filter((t) => t.neverMade && t.undone && t.callId !== null).map((t) => t.callId!);
        if (neverMadeIds.length > 0) {
          const rows = await modelDb.query<{ id: string; cost: number | null }>(
            "select id::text, cost::int from spending where id = any($1::bigint[])",
            [neverMadeIds],
          );
          for (const row of rows) expect(row.cost, `${label}: never-made call ${row.id} cost`).toBe(0);
        }

        // Verify paid_requests.calls matches our model for every request whose asked_at is tracked.
        const reqRows = await modelDb.query<{ request_key: string; calls: number; d: string }>(
          "select request_key, calls, (asked_at at time zone 'utc')::date::text as d from paid_requests",
        );
        for (const r of reqRows) {
          expect(r.calls, `${label}: calls for ${r.request_key.slice(0, 6)} on ${r.d}`).toBe(callsByReqDay.get(`${r.request_key}:${r.d}`) ?? 0);
        }
      };

      const doBegin = async (t: TryRec, label: string, delayed: boolean) => {
        const [beforeBudget] = await modelDb.query<{ total: number; today: number; day: string }>(
          "select spent_total::int as total, spent_today::int as today, day::text as day from budget",
        );
        const [row] = await modelDb.query<{ state: string; call_id: string | null; answer: string | null }>(
          "select state, call_id::text, encode(answer, 'base64') as answer from begin_paid_call($1, $2, 'closer look', 'made-up', $3, 15, $4)",
          [t.req.key, t.req.phone, t.most, t.tryId],
        );
        stats.begins += 1;
        if (t.undoRequested) {
          // A late begin after undo ran must reserve nothing and return 'lost'.
          expect(row!.state, `${label}: late begin after undo`).toBe("lost");
          expect(row!.call_id, `${label}: late begin reserved call`).toBeNull();
          t.phase = "done";
          return;
        }
        if (savedAnswer.has(t.req.key)) {
          expect(row!.state, `${label}: repeat of finished request`).toBe("finished");
          expect(row!.answer, `${label}: same saved answer`).toBe(savedAnswer.get(t.req.key));
          t.phase = "done";
          return;
        }
        if (row!.state !== "go") {
          t.phase = "done";
          return;
        }
        // Rule 2: never began over day or total limit.
        const todayBefore = beforeBudget!.day === today ? beforeBudget!.today : 0;
        expect(todayBefore + t.most <= dayLimit, `${label}: day limit`).toBe(true);
        expect(beforeBudget!.total + t.most <= totalLimit, `${label}: total limit`).toBe(true);
        t.callId = row!.call_id!;
        t.day = today;
        addCalls(t.req.key, today, 1);
        t.phase = delayed ? "undone-pending" : "awaiting-reply";
      };

      const doUndo = async (t: TryRec, label: string) => {
        t.undoRequested = true;
        t.neverMade = true;
        await modelDb.query("select undo_paid_call($1, $2)", [t.req.key, t.tryId]);
        stats.undos += 1;
        if (t.callId !== null && !t.undone && t.day !== null) {
          addCalls(t.req.key, t.day, -1);
          t.undone = true;
        }
        if (t.phase !== "delayed-begin") t.phase = "done";
        expect(true, label).toBe(true);
      };

      for (let step = 0; step < 40; step++) {
        const label = `r${round}s${step}`;
        const roll = rand();
        const delayedBegins = tries.filter((t) => t.phase === "delayed-begin");
        const awaitingReplies = tries.filter((t) => t.phase === "awaiting-reply");
        const running = tries.filter((t) => t.phase === "running");
        const undoPending = tries.filter((t) => t.phase === "undone-pending");

        if (roll < 0.28) {
          const req = pick(requests);
          const most = pick([50, 100, 150] as const);
          const t: TryRec = { req, tryId: randomUUID(), most, phase: "delayed-begin", callId: null, day: null, undone: false, undoRequested: false, neverMade: false };
          tries.push(t);
          if (rand() < 0.2) {
            // Delayed in network; stays in delayed-begin.
            stats.lateBegins += 1;
          } else {
            await doBegin(t, label, false);
          }
        } else if (roll < 0.36 && delayedBegins.length > 0) {
          await doBegin(pick(delayedBegins), label, true);
        } else if (roll < 0.44 && awaitingReplies.length > 0) {
          const t = pick(awaitingReplies);
          if (rand() < 0.65) {
            // Reply arrives on time -> run starts.
            expect(finishedOrLost.has(t.req.key), `${label}: second call after finished/lost`).toBe(false);
            expect(tries.filter((o) => o !== t && o.req.key === t.req.key && o.phase === "running").length, `${label}: two running`).toBe(0);
            t.phase = "running";
          } else {
            // Reply lost or came late -> never made, undo queued.
            t.neverMade = true;
            t.phase = "undone-pending";
          }
        } else if (roll < 0.56 && (undoPending.length > 0 || delayedBegins.length > 0)) {
          const t = undoPending.length > 0 ? pick(undoPending) : pick(delayedBegins);
          await doUndo(t, label);
        } else if (roll < 0.76 && running.length > 0) {
          const t = pick(running);
          const endRoll = rand();
          if (endRoll < 0.45) {
            const knownCost = rand() < 0.85 ? pick([0, 20, t.most, t.most + 15] as const) : null;
            const saveable = rand() < 0.85;
            const ans = saveable ? Buffer.from(`ans-${round}-${step}`).toString("base64") : null;
            await modelDb.query("select finish_paid_call($1, $2, false, decode($3, 'base64'))", [t.callId, knownCost, ans]);
            if (ans !== null) savedAnswer.set(t.req.key, ans);
            finishedOrLost.add(t.req.key);
            t.phase = "ended";
            stats.finishes += 1;
          } else if (endRoll < 0.68) {
            await modelDb.query("select finish_paid_call($1, null, true, null)", [t.callId]);
            t.phase = "ended";
            stats.fails += 1;
          } else if (endRoll < 0.88) {
            await modelDb.query("select finish_paid_call($1, 0, true, null)", [t.callId]);
            t.phase = "ended";
            stats.notCharged += 1;
          } else {
            finishedOrLost.add(t.req.key);
            t.phase = "never-ends";
            stats.neverEnds += 1;
          }
        } else if (roll < 0.84) {
          // Lead tries to settle an unknown-cost call by hand.
          const open = await modelDb.query<{ id: string }>("select id::text from spending where cost is null order by id limit 1");
          if (open[0]) {
            const canSettle = (await modelDb.query<{ blocked: boolean }>(
              "select exists (select from paid_requests where call_id = $1 and failed is null and asked_at > (select now from spend_clock.moment) - interval '1 day') as blocked",
              [open[0].id],
            ))[0]!.blocked;
            if (canSettle) {
              await expect(modelDb.query("select finish_paid_call($1, 25)", [open[0].id])).rejects.toThrow("may still answer");
            } else {
              await modelDb.query("select finish_paid_call($1, 25)", [open[0].id]);
              stats.handSettles += 1;
            }
          }
        } else if (roll < 0.92) {
          await modelDb.query("update spend_clock.moment set now = now + interval '20 seconds'");
          today = await getClockDay();
        } else {
          const jump = rand() < 0.5 ? "1 day" : "25 hours";
          await modelDb.query(`update spend_clock.moment set now = now + interval '${jump}'`);
          today = await getClockDay();
          stats.midnights += 1;
        }

        await checkInvariants(label);
      }
    }

    expect(Math.min(stats.begins, stats.lateBegins, stats.undos, stats.finishes, stats.notCharged, stats.fails, stats.neverEnds, stats.midnights)).toBeGreaterThan(20);
  }, 180_000); // GitHub asks a real Postgres, which takes several times as long
});

describe("round 6: nothing returned or thrown stops settlement", () => {
  const over = () => db.query("update paid_requests set busy_until = clock_timestamp() - interval '1 second'");
  const row = async () => (await db.query<{ failed: boolean | null; has_answer: boolean; cost: number | null }>("select failed, answer is not null as has_answer, cost::int from paid_requests join spending on spending.id = paid_requests.call_id"))[0]!;

  type ReturnCase = {
    name: string;
    result: () => unknown;
    first: { state: "finished"; answer: unknown } | { state: "lost" };
    saved: boolean;
    total: number;
    cost: number | null;
  };

  const cases: ReturnCase[] = [
    {
      name: "cost getter throws, valid answer",
      result: () => Object.defineProperty({ answer: "One" }, "cost", { get() { throw new Error("bad cost"); } }),
      first: { state: "finished", answer: "One" },
      saved: true,
      total: 100,
      cost: null,
    },
    {
      name: "answer getter throws, valid cost",
      result: () => Object.defineProperty({ cost: 40 }, "answer", { get() { throw new Error("bad answer"); } }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "both cost and answer getters throw",
      result: () => Object.defineProperties({}, {
        cost: { get() { throw new Error("bad cost"); } },
        answer: { get() { throw new Error("bad answer"); } },
      }),
      first: { state: "lost" },
      saved: false,
      total: 100,
      cost: null,
    },
    {
      name: "circular answer object, valid cost",
      result: () => {
        const circular: Record<string, unknown> = { name: "loop" };
        circular.self = circular;
        return { answer: circular, cost: 40 };
      },
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "BigInt answer, valid cost",
      result: () => ({ answer: 1n, cost: 40 }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "toJSON throws, valid cost",
      result: () => ({ answer: { toJSON() { throw new Error("bad json"); } }, cost: 40 }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "undefined answer, valid cost",
      result: () => ({ answer: undefined, cost: 40 }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "function answer, valid cost",
      result: () => ({ answer: () => "nope", cost: 40 }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "Symbol answer, valid cost",
      result: () => ({ answer: Symbol("nope"), cost: 40 }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "toJSON returns undefined, valid cost",
      result: () => ({ answer: { toJSON() { return undefined; } }, cost: 40 }),
      first: { state: "lost" },
      saved: false,
      total: 40,
      cost: 40,
    },
    {
      name: "nothing returned at all (undefined)",
      result: () => undefined,
      first: { state: "lost" },
      saved: false,
      total: 100,
      cost: null,
    },
    {
      name: "null returned",
      result: () => null,
      first: { state: "lost" },
      saved: false,
      total: 100,
      cost: null,
    },
    {
      name: "non-object primitive returned",
      result: () => "hello",
      first: { state: "lost" },
      saved: false,
      total: 100,
      cost: null,
    },
    {
      name: "cost getter returns unusable string, valid answer",
      result: () => Object.defineProperty({ answer: "One" }, "cost", { get() { return "5"; } }),
      first: { state: "finished", answer: "One" },
      saved: true,
      total: 100,
      cost: null,
    },
    {
      name: "valid answer normalized by JSON",
      result: () => ({ answer: { on: new Date(0), left: undefined, size: NaN, name: "One" }, cost: 40 }),
      first: { state: "finished", answer: { on: "1970-01-01T00:00:00.000Z", size: null, name: "One" } },
      saved: true,
      total: 40,
      cost: 40,
    },
    {
      name: "valid answer transformed by toJSON",
      result: () => ({ answer: { toJSON() { return { clean: true }; } }, cost: 40 }),
      first: { state: "finished", answer: { clean: true } },
      saved: true,
      total: 40,
      cost: 40,
    },
  ];

  it.each(cases)("$name", async ({ result, first, saved, total, cost }) => {
    const request = randomUUID();
    run.mockImplementationOnce(async () => result() as { answer: string; cost: number });
    const firstCall = await ask({ request });
    expect(firstCall).toStrictEqual(first);
    const immediateRetry = await ask({ request });
    expect(immediateRetry).toStrictEqual(first);
    await over();
    const lateRetry = await ask({ request });
    expect(lateRetry).toStrictEqual(first);
    expect(await row()).toEqual({ failed: false, has_answer: saved, cost });
    expect(await spent()).toEqual({ total, today: total });
    expect(run).toHaveBeenCalledOnce();
  });

  it("reads answer and cost exactly once each and never touches the returned object again", async () => {
    const request = randomUUID();
    const reads: PropertyKey[] = [];
    const proxy = new Proxy({ answer: "One", cost: 40 }, {
      get(target, prop) {
        reads.push(prop);
        return Reflect.get(target, prop);
      },
    });
    run.mockImplementationOnce(async () => proxy);
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    expect(reads.filter((prop) => prop === "cost")).toHaveLength(1);
    expect(reads.filter((prop) => prop === "answer")).toHaveLength(1);
    // Promise resolution probes "then"; nothing else may be read from the returned object.
    expect(reads.filter((prop) => prop !== "cost" && prop !== "answer" && prop !== "then")).toEqual([]);
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    await over();
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    expect(await spent()).toEqual({ total: 40, today: 40 });
    expect(run).toHaveBeenCalledOnce();
  });

  const thrownCases: Array<[string, () => unknown]> = [
    ["null", () => null],
    ["undefined", () => undefined],
    ["a string", () => "boom"],
    ["a Proxy whose getPrototypeOf throws", () => new Proxy({}, { getPrototypeOf() { throw new Error("hostile"); } })],
  ];

  it.each(thrownCases)("settles a failing run that throws %s like any other failure", async (_, makeError) => {
    const request = randomUUID();
    run.mockImplementationOnce(async () => { throw makeError(); });
    expect(await ask({ request })).toEqual({ state: "failed" });
    expect(await row()).toEqual({ failed: true, has_answer: false, cost: null });
    expect(await spent()).toEqual({ total: 100, today: 100 });
    // After a failed call, a retry starts a new call.
    run.mockResolvedValueOnce({ answer: "Recovered", cost: 40 });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Recovered" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(await spent()).toEqual({ total: 140, today: 140 });
  });
});

describe("round 7: result.then is not read a second time", () => {
  it("settles a result whose then throws on the second read", async () => {
    const request = randomUUID();
    let thenReads = 0;
    const tricky = {
      answer: "One",
      cost: 40,
      get then() {
        if (++thenReads >= 2) throw new Error("second then read");
        return undefined;
      },
    };
    run.mockImplementationOnce(() => Promise.resolve(tricky) as unknown as Promise<{ answer: string; cost: number }>);
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });

  it("settles a result whose then becomes a function on the second read", async () => {
    const request = randomUUID();
    let thenReads = 0;
    const tricky = {
      answer: "One",
      cost: 40,
      get then() {
        if (++thenReads >= 2) return () => {};
        return undefined;
      },
    };
    run.mockImplementationOnce(() => Promise.resolve(tricky) as unknown as Promise<{ answer: string; cost: number }>);
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    expect(await ask({ request })).toStrictEqual({ state: "finished", answer: "One" });
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });
});

describe("round 8: options are read once before the first await", () => {
  it("keeps each call's own options when the caller reuses the same options object", async () => {
    await limits(100, 100);
    const firstSession = randomUUID();
    const secondSession = randomUUID();
    const firstRequest = randomUUID();
    const secondRequest = randomUUID();
    const firstRun = vi.fn(async () => ({ answer: "First", cost: 40 }));
    const secondRun = vi.fn(async () => ({ answer: "Second", cost: 60 }));
    const options: Parameters<typeof paidCall<string>>[1] = {
      session: firstSession,
      request: firstRequest,
      service: "closer look",
      model: "model-a",
      most: 40,
      seconds: 5,
      run: firstRun,
      later,
    };
    const firstCall = paidCall(db, options);
    options.session = secondSession;
    options.request = secondRequest;
    options.service = "price search";
    options.model = "model-b";
    options.most = 60;
    options.seconds = 3;
    options.run = secondRun;
    const secondCall = paidCall(db, options);

    expect(await firstCall).toStrictEqual({ state: "finished", answer: "First" });
    expect(await secondCall).toStrictEqual({ state: "finished", answer: "Second" });
    expect(firstRun).toHaveBeenCalledOnce();
    expect(secondRun).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 100, today: 100 });
    expect(await db.query("select service, model, reserved::int, cost::int from spending order by id")).toEqual([
      { service: "closer look", model: "model-a", reserved: 40, cost: 40 },
      { service: "price search", model: "model-b", reserved: 60, cost: 60 },
    ]);
    // First session's retry gets its own answer, never the second session's.
    expect(await paidCall(db, { session: firstSession, request: firstRequest, service: "closer look", model: "model-a", most: 40, seconds: 5, run: vi.fn(), later })).toStrictEqual({ state: "finished", answer: "First" });
    expect(await paidCall(db, { session: secondSession, request: secondRequest, service: "price search", model: "model-b", most: 60, seconds: 3, run: vi.fn(), later })).toStrictEqual({ state: "finished", answer: "Second" });
  });

  type OptionName = "session" | "request" | "service" | "model" | "most" | "seconds" | "run" | "later";
  const optionNames: OptionName[] = ["session", "request", "service", "model", "most", "seconds", "run", "later"];

  it.each(optionNames)("ignores mutating %s right after calling paidCall", async (option) => {
    const originalSession = randomUUID();
    const originalRequest = randomUUID();
    const originalRun = vi.fn(async () => ({ answer: "Original", cost: 40 }));
    const wrongRun = vi.fn(async () => ({ answer: "Wrong", cost: 90 }));
    const originalLaterWork: Promise<unknown>[] = [];
    const wrongLaterWork: Promise<unknown>[] = [];
    const options: Parameters<typeof paidCall<string>>[1] = {
      session: originalSession,
      request: originalRequest,
      service: "closer look",
      model: "model-a",
      most: 100,
      seconds: 0.05,
      run: originalRun,
      later: (work) => { originalLaterWork.push(work); },
    };
    const dbToUse: Db = option === "later"
      ? { query: ((text: string, params?: unknown[]) => (text.includes("finish_paid_call") ? new Promise(() => {}) : db.query(text, params))) as Db["query"] }
      : db;
    if (option === "later") {
      originalRun.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve({ answer: "Late", cost: 40 }), 2_200)));
    }

    const pending = paidCall(dbToUse, options);
    if (option === "session") options.session = randomUUID();
    else if (option === "request") options.request = randomUUID();
    else if (option === "service") options.service = "price search";
    else if (option === "model") options.model = "model-b";
    else if (option === "most") options.most = 1;
    else if (option === "seconds") options.seconds = 0.001;
    else if (option === "run") options.run = wrongRun;
    else if (option === "later") options.later = (work) => { wrongLaterWork.push(work); };

    const result = await pending;
    if (option === "later") {
      expect(result).toEqual({ state: "failed" });
      expect(originalLaterWork).toHaveLength(1);
      expect(wrongLaterWork).toHaveLength(0);
    } else {
      expect(result).toStrictEqual({ state: "finished", answer: "Original" });
      expect(originalRun).toHaveBeenCalledOnce();
      expect(wrongRun).not.toHaveBeenCalled();
      expect(await spent()).toEqual({ total: 40, today: 40 });
      expect(await db.query("select service, model, reserved::int, cost::int from spending")).toEqual([
        { service: "closer look", model: "model-a", reserved: 100, cost: 40 },
      ]);
      expect(await paidCall(db, { session: originalSession, request: originalRequest, service: "closer look", model: "model-a", most: 100, seconds: 5, run: wrongRun, later })).toStrictEqual({ state: "finished", answer: "Original" });
      if (option === "most") expect(console.error).not.toHaveBeenCalled();
    }
  }, 10_000);

  it("reads every option getter exactly once", async () => {
    const firstSession = randomUUID();
    const firstRequest = randomUUID();
    const firstRun = vi.fn(async () => ({ answer: "First", cost: 40 }));
    const wrongRun = vi.fn(async () => ({ answer: "Wrong", cost: 90 }));
    const originalLaterWork: Promise<unknown>[] = [];
    const wrongLaterWork: Promise<unknown>[] = [];
    const reads: Record<string, number> = {};
    const once = <V,>(name: string, first: V, second: V) => ({
      get() {
        reads[name] = (reads[name] ?? 0) + 1;
        return reads[name] === 1 ? first : second;
      },
    });
    const options = Object.defineProperties({}, {
      session: once("session", firstSession, randomUUID()),
      request: once("request", firstRequest, randomUUID()),
      service: once("service", "closer look" as const, "price search" as const),
      model: once("model", "model-a", "model-b"),
      most: once("most", 100, 1),
      seconds: once("seconds", 5, 0.001),
      run: once("run", firstRun, wrongRun),
      later: once("later", (work: Promise<unknown>) => { originalLaterWork.push(work); }, (work: Promise<unknown>) => { wrongLaterWork.push(work); }),
    }) as Parameters<typeof paidCall<string>>[1];

    expect(await paidCall(db, options)).toStrictEqual({ state: "finished", answer: "First" });
    expect(reads).toEqual({ session: 1, request: 1, service: 1, model: 1, most: 1, seconds: 1, run: 1, later: 1 });
    expect(firstRun).toHaveBeenCalledOnce();
    expect(wrongRun).not.toHaveBeenCalled();
    expect(wrongLaterWork).toHaveLength(0);
    expect(await spent()).toEqual({ total: 40, today: 40 });
    expect(await db.query("select service, model, reserved::int, cost::int from spending")).toEqual([
      { service: "closer look", model: "model-a", reserved: 100, cost: 40 },
    ]);
    expect(await paidCall(db, { session: firstSession, request: firstRequest, service: "closer look", model: "model-a", most: 100, seconds: 5, run: wrongRun, later })).toStrictEqual({ state: "finished", answer: "First" });
  });
});
