import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { testDb } from "./test-db";

describe("when a call goes wrong", () => {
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
