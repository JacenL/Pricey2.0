import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { paidCall } from "@/server/spending";
import { createSpendingContext } from "./spending-helpers";

const ctx = createSpendingContext();
const { phone, run, unfinished, later, limits, spent } = ctx;

describe("the spending limit (S6.3)", () => {
  it("undoes a lost reservation before it answers, or hands the rest to the server", async () => {
    await limits(100, 100, 1);
    for (const failures of [0, 1, 2]) {
      const request = randomUUID();
      let undos = 0;
      unfinished.length = 0;
      const losing: Db = { query: (async (text: string, params?: unknown[]) => {
        if (text.includes("undo_paid_call") && ++undos <= failures) throw new Error("the connection was lost");
        const rows = await ctx.db.query(text, params);
        if (text.includes("begin_paid_call")) throw new Error("the reply was lost");
        return rows;
      }) as Db["query"] };
      await expect(paidCall(losing, { session: phone, request, service: "closer look", model: "made-up", most: 100, seconds: 5, run, later })).rejects.toThrow("the reply was lost");
      expect(unfinished).toHaveLength(failures ? 1 : 0);
      expect((await spent()).total).toBe(failures ? 100 : 0);
      await Promise.all(unfinished);
      expect(await spent()).toEqual({ total: 0, today: 0 });
      expect(await ctx.db.query("select sum(calls)::int as calls from paid_requests")).toEqual([{ calls: 0 }]);
    }
    expect(run).not.toHaveBeenCalled();
  }, 20_000);
});

describe("asking again (S3.8)", () => {
  it("gives the answer when the database hangs while the end is written down", async () => {
    let start = 0;
    const hanging: Db = { query: ((text: string, params?: unknown[]) => {
      if (text.includes("finish_paid_call")) {
        if (!start) start = Date.now();
        return new Promise(() => {});
      }
      return ctx.db.query(text, params);
    }) as Db["query"] };
    expect(await paidCall(hanging, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 0.05, run, later })).toEqual({ state: "finished", answer: "Acme One" });
    expect(Date.now() - start).toBeLessThan(6_000);
  }, 10_000);
});
