import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, vi } from "vitest";
import type { Db } from "@/db/client";
import { paidCall } from "@/server/spending";
import { testDb } from "./test-db";

export const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Elapsed milliseconds since `started` was captured, using both monotonic and wall clocks like `spending.ts`. */
export const clockStart = () => [performance.now(), Date.now()] as const;
export const elapsedSince = (started: readonly [number, number]) => Math.max(performance.now() - started[0], Date.now() - started[1]);

export function createSpendingContext() {
  let db!: Db;
  const phone = randomUUID();
  const run = vi.fn(async (): Promise<{ answer: string; cost: number }> => ({ answer: "Acme One", cost: 40 }));
  /** What the server still has to finish after its answer. */
  const unfinished: Promise<unknown>[] = [];
  const later = (work: Promise<unknown>) => { unfinished.push(work); };

  const limits = (day: number, total: number, calls = 100) =>
    db.query("update budget set day_limit = $1, total_limit = $2, phone_calls = $3, spent_total = 0, spent_today = 0, day = (clock_timestamp() at time zone 'utc')::date", [day, total, calls]);
  const ask = (change: Partial<Parameters<typeof paidCall<string>>[1]> = {}) =>
    paidCall(db, { session: phone, request: randomUUID(), service: "closer look", model: "made-up", most: 100, seconds: 5, run, later, ...change });
  const spent = async () => (await db.query<{ total: number; today: number }>("select spent_total::int as total, spent_today::int as today from budget"))[0]!;
  const yesterday = async () => {
    await db.query("update budget set day = day - 1");
    await db.query("update spending set day = day - 1, started_at = started_at - interval '1 day'");
    await db.query("update paid_requests set asked_at = asked_at - interval '1 day'");
  };
  const over = () => db.query("update paid_requests set busy_until = clock_timestamp() - interval '1 second'");

  beforeAll(async () => { db = await testDb(); });
  beforeEach(async () => {
    await db.query("truncate spending cascade");
    await limits(1_000, 10_000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    run.mockReset().mockResolvedValue({ answer: "Acme One", cost: 40 });
  });

  return {
    get db() { return db; },
    phone,
    run,
    unfinished,
    later,
    limits,
    ask,
    spent,
    yesterday,
    over,
  };
}
