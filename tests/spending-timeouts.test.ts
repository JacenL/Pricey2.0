import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { paidCall } from "@/server/spending";
import { createSpendingContext } from "./spending-helpers";

const ctx = createSpendingContext();
const { phone, run, later, ask, spent } = ctx;

describe("asking again (S3.8)", () => {
  it("does not wait for a reservation that hangs, and gives it back when it comes after all", async () => {
    const request = randomUUID();
    let arrive = () => {};
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    const hanging: Db = { query: (async (text: string, params?: unknown[]) => {
      const rows = await ctx.db.query(text, params);
      if (text.includes("begin_paid_call")) await late;
      return rows;
    }) as Db["query"] };
    const start = performance.now();
    try {
      expect(await paidCall(hanging, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 0.05, run, later })).toEqual({ state: "failed" });
      expect(performance.now() - start).toBeLessThan(6_000);
      await vi.waitFor(async () => expect(await spent()).toEqual({ total: 0, today: 0 }), { timeout: 5_000 });
    } finally {
      arrive();
    }
    expect(run).not.toHaveBeenCalled();
    expect((await ask({ request })).state).toBe("finished");
    expect(run).toHaveBeenCalledOnce();
  }, 10_000);
});

describe("when a call goes wrong", () => {
  it("stops a late begin_paid_call that commits after undo_paid_call ran", async () => {
    await ctx.db.query("delete from undone_paid_tries"); // the marks of the tests before
    const request = randomUUID();
    let arrive = () => {};
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    let pendingBegin: Promise<unknown> | undefined;
    const delayed: Db = {
      query: (async (text: string, params?: unknown[]) => {
        if (text.includes("begin_paid_call")) {
          const work = late.then(() => ctx.db.query(text, params));
          pendingBegin = work;
          return work;
        }
        return ctx.db.query(text, params);
      }) as Db["query"],
    };
    const start = performance.now();
    try {
      expect(await paidCall(delayed, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 1, run, later })).toEqual({ state: "failed" });
      expect(performance.now() - start).toBeLessThan(6_000);
      await vi.waitFor(async () => expect(await ctx.db.query("select 1 from undone_paid_tries")).toHaveLength(1), { timeout: 5_000 });
    } finally {
      arrive();
    }
    await pendingBegin;
    expect(await spent()).toEqual({ total: 0, today: 0 });
    expect(run).not.toHaveBeenCalled();
    expect((await ask({ request })).state).toBe("finished");
    expect(run).toHaveBeenCalledOnce();
  }, 10_000);
});
