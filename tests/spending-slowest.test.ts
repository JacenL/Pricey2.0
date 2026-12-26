import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { HELD, paidCall } from "@/server/spending";
import { clockStart, createSpendingContext, elapsedSince, wait } from "./spending-helpers";

const ctx = createSpendingContext();
const { phone, run, later, ask } = ctx;

describe("asking again (S3.8)", () => {
  it("says busy, never lost, until the slowest call is written down, so nobody taps again and pays twice", async () => {
    const request = randomUUID();
    const held: unknown[] = [];
    let writes = 0;
    let third = () => {};
    const thirdWrite = new Promise<void>((resolve) => { third = resolve; });
    let callStart = clockStart();
    // It starts as late as it may, answers in the grace time, and only the third try to write that down works, slowly.
    const slowest: Db = { query: (async (text: string, params?: unknown[]) => {
      if (text.includes("begin_paid_call")) { held.push(params?.[5]); const rows = await ctx.db.query(text, params); await wait(Math.max(0, 4_700 - elapsedSince(callStart))); return rows; }
      if (text.includes("finish_paid_call")) {
        if (++writes < 3) return new Promise(() => {});
        const thirdStart = clockStart();
        third();
        await wait(Math.max(0, 1_000 - elapsedSince(thirdStart)));
      }
      return ctx.db.query(text, params);
    }) as Db["query"] };
    run.mockImplementation(async () => { const runStart = clockStart(); await wait(Math.max(0, 2_700 - elapsedSince(runStart))); return { answer: "Acme One", cost: 40 }; });
    callStart = clockStart();
    const first = paidCall(slowest, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later });
    const reached = await Promise.race([
      thirdWrite.then(() => "third" as const),
      first.then((result) => ({ ended: result })),
    ]);
    if (reached !== "third") throw new Error(`The slowest call ended with ${JSON.stringify(reached.ended)} before the third write`);
    expect(await ask({ request })).toEqual({ state: "busy" });
    expect(await first).toEqual({ state: "finished", answer: "Acme One" });
    expect(await ask({ request })).toEqual({ state: "finished", answer: "Acme One" });
    expect(run).toHaveBeenCalledOnce();
    // A late start (5 s), the grace time (2 s), and three tries to write with their pauses (5 s), and never less.
    expect(held).toEqual([1 + HELD]);
    expect(HELD).toBeGreaterThanOrEqual(5 + 2 + 5);
  }, 30_000);
});
