import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { paidCall } from "@/server/spending";
import { createSpendingContext } from "./spending-helpers";

const ctx = createSpendingContext();
const { run, limits, ask, spent, over } = ctx;

describe("asking again (S3.8)", () => {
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
    await vi.waitFor(async () => expect(await ask({ request })).toEqual({ state: "finished", answer: "Very late" }), { timeout: 5_000 });
    expect(run).toHaveBeenCalledOnce();
    expect(await spent()).toEqual({ total: 40, today: 40 });
  }, 15_000);

  it("may be made again when a stopped call ends with an error much later", async () => {
    const request = randomUUID();
    let fail: (error: Error) => void = () => {};
    run.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    expect(await ask({ request, seconds: 0.05 })).toEqual({ state: "failed" });
    fail(new Error("gone at last"));
    await vi.waitFor(async () => expect((await ask({ request })).state).toBe("finished"), { timeout: 5_000 });
    expect(await spent()).toEqual({ total: 140, today: 140 });
  }, 15_000);

  it("lets nobody settle a call by hand while it may still answer, so its money is never given to another", async () => {
    await limits(100, 100);
    let answer: (result: { answer: string; cost: number }) => void = () => {};
    run.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    expect((await ask({ seconds: 0.05 })).state).toBe("failed");
    await over();
    await expect(ctx.db.query("select finish_paid_call(id, 0) from spending")).rejects.toThrow("may still answer");
    expect((await ask()).state).toBe("paused");
    answer({ answer: "Very late", cost: 90 });
    await vi.waitFor(async () => expect(await spent()).toEqual({ total: 90, today: 90 }), { timeout: 5_000 });
    expect((await ask()).state).toBe("paused");
    await expect(ctx.db.query("select finish_paid_call(id, 0) from spending")).rejects.toThrow("already known");
  }, 15_000);
});

describe("when a call goes wrong", () => {
  it("lets the lead fill in the cost of a lost call a day later, when no answer can come any more", async () => {
    run.mockImplementationOnce(() => new Promise(() => {}));
    expect((await ask({ seconds: 0.05 })).state).toBe("failed");
    await ctx.db.query("update paid_requests set busy_until = clock_timestamp() - interval '1 second'");
    await expect(ctx.db.query("select finish_paid_call(id, 25) from spending")).rejects.toThrow("may still answer");
    await ctx.db.query("update paid_requests set asked_at = asked_at - interval '25 hours'");
    await ctx.db.query("select finish_paid_call(id, 25) from spending");
    expect(await spent()).toEqual({ total: 25, today: 25 });
  }, 15_000);
});

describe("round 8: options are read once before the first await", () => {
  it("ignores mutating later right after calling paidCall", async () => {
    const originalSession = randomUUID();
    const originalRequest = randomUUID();
    const originalRun = vi.fn(async () => ({ answer: "Original", cost: 40 }));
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
    const dbToUse: Db = { query: ((text: string, params?: unknown[]) => (text.includes("finish_paid_call") ? new Promise(() => {}) : ctx.db.query(text, params))) as Db["query"] };
    originalRun.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve({ answer: "Late", cost: 40 }), 2_400)));

    const pending = paidCall(dbToUse, options);
    options.later = (work) => { wrongLaterWork.push(work); };

    const result = await pending;
    expect(result).toEqual({ state: "failed" });
    expect(originalLaterWork).toHaveLength(1);
    expect(wrongLaterWork).toHaveLength(0);
  }, 10_000);
});
