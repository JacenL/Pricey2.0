import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { NotCharged, paidCall } from "@/server/spending";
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
const ask = (change: Partial<Parameters<typeof paidCall<string>>[1]> = {}) =>
  paidCall(db, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run, ...change });
const spent = async () => (await db.query<{ total: number; today: number }>("select spent_total::int as total, spent_today::int as today from budget"))[0]!;
const yesterday = async () => {
  await db.query("update budget set day = day - 1");
  await db.query("update spending set started_at = started_at - interval '1 day'");
  await db.query("update paid_requests set asked_at = asked_at - interval '1 day'");
};

describe("the spending limit (S6.3)", () => {
  it("starts at nothing, so no call can be made before the lead sets the limits", async () => {
    const fresh = await testDb();
    expect(await paidCall(fresh, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 1, seconds: 5, run })).toEqual({ state: "phone limit" });
    await fresh.query("update budget set phone_calls = 5");
    expect(await paidCall(fresh, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 1, seconds: 5, run })).toEqual({ state: "paused" });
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

  it("limits the calls of one phone in a day, whatever they cost", async () => {
    await limits(1_000, 10_000, 2);
    expect([(await ask()).state, (await ask()).state, (await ask()).state]).toEqual(["finished", "finished", "phone limit"]);
    expect((await ask({ session: randomUUID() })).state).toBe("finished");
    await yesterday();
    expect((await ask()).state).toBe("finished");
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
    await ask({ request });
    const [row] = await db.query<{ text: string }>("select row_to_json(q)::text || encode(answer, 'escape') as text from paid_requests q");
    expect(row!.text).not.toMatch(/Acme|One/);
    expect(row!.text).not.toContain(request);
  });
});

describe("when a call goes wrong", () => {
  it("counts the whole reservation when it is stopped after the service accepted it, and does not repeat it", async () => {
    const request = randomUUID();
    let stopped = false;
    run.mockImplementation(((signal: AbortSignal) => new Promise(() => signal.addEventListener("abort", () => { stopped = true; }))) as unknown as typeof run);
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

  it("counts a cost above the reservation in full, and an unreadable cost as the reservation", async () => {
    run.mockResolvedValueOnce({ answer: "One", cost: 130 }).mockResolvedValueOnce({ answer: "Two", cost: NaN });
    await ask();
    expect(await spent()).toEqual({ total: 130, today: 130 });
    expect(await ask()).toEqual({ state: "finished", answer: "Two" });
    expect(await spent()).toEqual({ total: 230, today: 230 });
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("still gives the answer when the database is gone afterwards, and keeps the reservation", async () => {
    const real = db.query;
    const flaky: Db = { query: ((text: string, params?: unknown[]) => (text.includes("finish_paid_call") ? Promise.reject(new Error("gone")) : real(text, params))) as Db["query"] };
    expect(await paidCall(flaky, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run })).toEqual({ state: "finished", answer: "Acme One" });
    expect(await spent()).toEqual({ total: 100, today: 100 });
  });

  it.each([["nothing", undefined], ["a number too large to write down", 1n]])("still gives an answer that cannot be saved (%s), and counts its real cost", async (_, answer) => {
    run.mockResolvedValue({ answer: answer as unknown as string, cost: 40 });
    expect(await ask()).toEqual({ state: "finished", answer });
    expect(await spent()).toEqual({ total: 40, today: 40 });
  });

  it("makes no call when the database is gone before", async () => {
    await expect(paidCall({ query: () => Promise.reject(new Error("gone")) }, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run })).rejects.toThrow("gone");
    expect(run).not.toHaveBeenCalled();
  });
});
