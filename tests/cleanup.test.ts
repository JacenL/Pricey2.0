import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { Client } from "pg";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { paidCall } from "@/server/spending";
import { fingerprint, localServer, testDb } from "./test-db";

const CATALOGUE_LOCK = 7003003;

/** Runs steps in one transaction on a connection of its own when TEST_DATABASE_URL is set, or in sequence on PGlite. */
async function together(db: Db, steps: ReadonlyArray<readonly [string, unknown[]?]>): Promise<void> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) {
    await db.query("begin");
    try {
      for (const [text, params] of steps) await db.query(text, params ?? []);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
    return;
  }
  const [row] = await db.query<{ name: string }>("select current_database() as name");
  const client = new Client({ ...localServer(server), database: row!.name });
  await client.connect();
  try {
    await client.query("begin");
    for (const [text, params] of steps) await client.query(text, params ?? []);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let db: Db;
beforeAll(async () => { db = await testDb(); });

const resetDay = () => db.query("update cleanups set last_day = (clock_timestamp() at time zone 'utc')::date - 1");
const todayUtc = async () => (await db.query<{ today: string }>("select (clock_timestamp() at time zone 'utc')::date::text as today"))[0]!.today;
const lastDay = async () => (await db.query<{ last_day: string }>("select last_day::text from cleanups"))[0]!.last_day;

const hexKey = () => randomBytes(32).toString("hex");
const sha256 = () => randomBytes(32).toString("hex");

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function addLook(opts: {
  maker: string;
  model: string;
  createdAgo: string;
  checked?: boolean;
  twinsChecked?: boolean;
}) {
  const [row] = await db.query<{ id: string }>(
    `insert into looks (category, maker, model, created_at, checked_at, twins_checked_at)
     values ('phone', $1, $2, clock_timestamp() - $3::interval, case when $4 then clock_timestamp() - $3::interval end, case when $5 then clock_timestamp() - $3::interval end)
     returning id::text`,
    [opts.maker, opts.model, opts.createdAgo, opts.checked ?? false, opts.twinsChecked ?? false],
  );
  return row!.id;
}

async function addVersion(lookId: string, details: Record<string, string> = {}, checked = false) {
  const [row] = await db.query<{ id: string }>(
    `insert into versions (look_id, details, checked_at)
     values ($1, $2::jsonb, case when $3 then clock_timestamp() end)
     returning id::text`,
    [lookId, JSON.stringify(details), checked],
  );
  return row!.id;
}

async function addPrice(versionId: string, checked = false) {
  const [row] = await db.query<{ id: string }>(
    `insert into prices (version_id, condition, low_cents, high_cents, basis, evidence_count, source_url, source_name, priced_on, checked_at)
     values ($1, 'new', 10000, 12000, 'retail', 1, 'https://example.com/item', 'Example', current_date, case when $2 then clock_timestamp() end)
     returning id::text`,
    [versionId, checked],
  );
  return row!.id;
}

async function addPictureWithFingerprint(lookId: string, direction = 0) {
  const [pic] = await db.query<{ id: string }>(
    `insert into reference_pictures (look_id, url, sha256, width, height)
     values ($1, 'https://example.com/pic.jpg', $2, 100, 100)
     returning id::text`,
    [lookId, sha256()],
  );
  await db.query(
    `insert into fingerprints_models_1 (picture_id, numbers) values ($1, $2::vector)`,
    [pic!.id, fingerprint(direction)],
  );
  return pic!.id;
}

async function addSpending(opts: { startedAgo: string; cost: number | null; reserved?: number; day?: string }) {
  const [row] = await db.query<{ id: string }>(
    `insert into spending (started_at, day, service, model, reserved, cost)
     values (clock_timestamp() - $1::interval, coalesce($4::date, ((clock_timestamp() - $1::interval) at time zone 'utc')::date), 'closer look', 'made-up', $2, $3)
     returning id::text`,
    [opts.startedAgo, opts.reserved ?? 100, opts.cost, opts.day ?? null],
  );
  return row!.id;
}

async function addPaidRequest(opts: {
  requestKey?: string;
  tryId?: string;
  sessionId?: string;
  callId: string;
  askedAgo: string;
  busyOffset: string;
  failed?: boolean | null;
  answer?: string | null;
}) {
  const key = opts.requestKey ?? hexKey();
  const tryId = opts.tryId ?? randomUUID();
  await db.query(
    `insert into paid_requests (request_key, session_id, call_id, try_id, asked_at, busy_until, failed, answer)
     values ($1, $2, $3, $4, clock_timestamp() - $5::interval, clock_timestamp() + $6::interval, $7, $8)`,
    [key, opts.sessionId ?? randomUUID(), opts.callId, tryId, opts.askedAgo, opts.busyOffset, opts.failed ?? null, opts.answer ? Buffer.from(opts.answer) : null],
  );
  return { requestKey: key, tryId };
}

async function addUndoneTry(opts: { requestKey: string; tryId?: string; undoneAgo: string }) {
  const tryId = opts.tryId ?? randomUUID();
  await db.query(
    `insert into undone_paid_tries (request_key, try_id, undone_at)
     values ($1, $2, clock_timestamp() - $3::interval)`,
    [opts.requestKey, tryId, opts.undoneAgo],
  );
  return { requestKey: opts.requestKey, tryId };
}

async function addPasswordTry(address: string, triedAgo: string, wrong = true) {
  const [row] = await db.query<{ id: string }>(
    `insert into password_tries (address, tried_at, wrong)
     values ($1, clock_timestamp() - $2::interval, $3)
     returning id::text`,
    [address, triedAgo, wrong],
  );
  return row!.id;
}

async function readBudget() {
  const [row] = await db.query<{
    total_limit: string;
    day_limit: string;
    phone_calls: number;
    spent_total: string;
    day: string;
    spent_today: string;
  }>("select total_limit::text, day_limit::text, phone_calls, spent_total::text, day::text, spent_today::text from budget");
  return row!;
}

beforeEach(async () => {
  await db.query("delete from look_twins");
  await db.query("delete from outside_twins");
  await db.query("delete from looks");
  await db.query("delete from paid_requests");
  await db.query("delete from undone_paid_tries");
  await db.query("delete from spending");
  await db.query("delete from password_tries");
  await db.query("update budget set total_limit = 0, day_limit = 0, phone_calls = 0, spent_total = 0, spent_today = 0, day = (clock_timestamp() at time zone 'utc')::date");
  await resetDay();
});

describe("clean_up() in the database", () => {
  it("deletes unchecked looks older than 180 days with all their children, and keeps those just inside", async () => {
    const oldId = await addLook({ maker: "Old", model: "Unchecked", createdAgo: "180 days 1 minute" });
    const oldVersionId = await addVersion(oldId);
    const oldPriceId = await addPrice(oldVersionId);
    const oldPicId = await addPictureWithFingerprint(oldId, 0);
    await db.query("insert into name_fingerprints_models_1 (look_id, words, numbers) values ($1, 'Old Unchecked', $2::vector)", [oldId, fingerprint(0)]);

    const twinCheckLookId = await addLook({ maker: "Twin", model: "Checked", createdAgo: "10 days", checked: true, twinsChecked: true });
    await db.query("insert into outside_twins (look_id, maker, model, source_url) values ($1, 'Twin', 'Checked', 'https://example.com/twin')", [oldId]);

    const freshId = await addLook({ maker: "Fresh", model: "Unchecked", createdAgo: "179 days 23 hours" });
    await addVersion(freshId);

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    expect(await db.query("select id::text from looks where id = $1", [oldId])).toEqual([]);
    expect(await db.query("select id::text from versions where id = $1", [oldVersionId])).toEqual([]);
    expect(await db.query("select id::text from prices where id = $1", [oldPriceId])).toEqual([]);
    expect(await db.query("select id::text from reference_pictures where id = $1", [oldPicId])).toEqual([]);
    expect(await db.query("select picture_id::text from fingerprints_models_1 where picture_id = $1", [oldPicId])).toEqual([]);
    expect(await db.query("select look_id::text from name_fingerprints_models_1 where look_id = $1", [oldId])).toEqual([]);
    expect(await db.query("select look_id::text from outside_twins where look_id = $1", [oldId])).toEqual([]);

    // The outside_twins cascade delete triggers forget_twins_check on the matching look.
    const [twinCheck] = await db.query<{ twins_checked_at: string | null }>("select twins_checked_at::text from looks where id = $1", [twinCheckLookId]);
    expect(twinCheck!.twins_checked_at).toBeNull();

    expect(await db.query("select id::text from looks where id = $1", [freshId])).toHaveLength(1);
  });

  it("keeps old looks that are checked or have a checked version or price", async () => {
    const checkedLook = await addLook({ maker: "Old", model: "Checked Look", createdAgo: "200 days", checked: true });

    const withCheckedVersion = await addLook({ maker: "Old", model: "Checked Version", createdAgo: "200 days" });
    await addVersion(withCheckedVersion, { storage: "128 GB" }, true);

    const withCheckedPrice = await addLook({ maker: "Old", model: "Checked Price", createdAgo: "200 days" });
    const uncheckedVersion = await addVersion(withCheckedPrice, { storage: "256 GB" }, false);
    await addPrice(uncheckedVersion, true);

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const remaining = (await db.query<{ id: string }>("select id::text from looks order by id")).map((r) => r.id).sort();
    expect(remaining).toEqual([checkedLook, withCheckedVersion, withCheckedPrice].sort());
  });

  it("deletes an old unchecked look whose twin is checked, keeping the twin with twins_checked_at reset", async () => {
    const oldUnchecked = await addLook({ maker: "Old", model: "Unchecked Twin", createdAgo: "200 days" });
    const checkedTwin = await addLook({ maker: "Checked", model: "Twin Keeper", createdAgo: "200 days", checked: true, twinsChecked: true });
    await db.query("insert into look_twins (look_id, twin_id) values (least($1::bigint, $2::bigint), greatest($1::bigint, $2::bigint))", [oldUnchecked, checkedTwin]);

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    expect(await db.query("select id::text from looks where id = $1", [oldUnchecked])).toEqual([]);
    expect(await db.query("select * from look_twins")).toEqual([]);
    const [keeper] = await db.query<{ id: string; twins_checked_at: string | null }>("select id::text, twins_checked_at::text from looks where id = $1", [checkedTwin]);
    expect(keeper).toEqual({ id: checkedTwin, twins_checked_at: null });
  });

  it("deletes two old unchecked looks that are twins of each other", async () => {
    const twinA = await addLook({ maker: "Old", model: "Twin A", createdAgo: "200 days" });
    const twinB = await addLook({ maker: "Old", model: "Twin B", createdAgo: "200 days" });
    await db.query("insert into look_twins (look_id, twin_id) values (least($1::bigint, $2::bigint), greatest($1::bigint, $2::bigint))", [twinA, twinB]);

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    expect(await db.query("select id::text from looks where id in ($1, $2)", [twinA, twinB])).toEqual([]);
    expect(await db.query("select * from look_twins")).toEqual([]);
  });

  it("deletes an old unchecked look with a young unchecked twin, keeping the young twin with twins_checked_at reset", async () => {
    const oldUnchecked = await addLook({ maker: "Old", model: "Unchecked One", createdAgo: "200 days" });
    const youngUnchecked = await addLook({ maker: "Young", model: "Unchecked Twin", createdAgo: "10 days", twinsChecked: true });
    await db.query("insert into look_twins (look_id, twin_id) values (least($1::bigint, $2::bigint), greatest($1::bigint, $2::bigint))", [oldUnchecked, youngUnchecked]);

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    expect(await db.query("select id::text from looks where id = $1", [oldUnchecked])).toEqual([]);
    expect(await db.query("select * from look_twins")).toEqual([]);
    const [keeper] = await db.query<{ id: string; twins_checked_at: string | null }>("select id::text, twins_checked_at::text from looks where id = $1", [youngUnchecked]);
    expect(keeper).toEqual({ id: youngUnchecked, twins_checked_at: null });
  });

  it("deletes spending older than 1 year including null cost without changing budget, keeping recent or busy calls", async () => {
    await db.query("update budget set spent_total = 500, spent_today = 50");

    const oldSettled = await addSpending({ startedAgo: "1 year 1 minute", cost: 40 });
    const oldUnknownCost = await addSpending({ startedAgo: "1 year 1 day", cost: null });
    const freshSettled = await addSpending({ startedAgo: "364 days 23 hours", cost: 40 });
    const oldBusySpend = await addSpending({ startedAgo: "1 year 1 day", cost: null });
    await addPaidRequest({ callId: oldBusySpend, askedAgo: "2 days", busyOffset: "1 hour" });

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const remaining = (await db.query<{ id: string }>("select id::text from spending")).map((r) => r.id).sort();
    expect(remaining).toEqual([freshSettled, oldBusySpend].sort());
    expect(remaining).not.toContain(oldSettled);
    expect(remaining).not.toContain(oldUnknownCost);

    const [budget] = await db.query<{ spent_total: string; spent_today: string }>("select spent_total::text, spent_today::text from budget");
    expect(budget).toEqual({ spent_total: "500", spent_today: "50" });
  });

  it("deletes password tries older than 1 day and keeps those just inside", async () => {
    const oldTry = await addPasswordTry("192.0.2.1", "1 day 1 minute");
    const freshTry = await addPasswordTry("192.0.2.2", "23 hours 59 minutes");

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const remaining = (await db.query<{ id: string }>("select id::text from password_tries")).map((r) => r.id);
    expect(remaining).toEqual([freshTry]);
    expect(remaining).not.toContain(oldTry);
  });

  it("deletes non-busy paid requests older than 1 day, and keeps recent or busy ones", async () => {
    const spendOldDone = await addSpending({ startedAgo: "2 days", cost: 40 });
    const spendFresh = await addSpending({ startedAgo: "12 hours", cost: 40 });
    const spendOldBusy = await addSpending({ startedAgo: "2 days", cost: null });

    const oldDone = await addPaidRequest({ callId: spendOldDone, askedAgo: "1 day 1 minute", busyOffset: "-1 hour", failed: false, answer: "locked" });
    const fresh = await addPaidRequest({ callId: spendFresh, askedAgo: "23 hours 59 minutes", busyOffset: "-1 hour", failed: false, answer: "locked" });
    const oldBusy = await addPaidRequest({ callId: spendOldBusy, askedAgo: "1 day 1 minute", busyOffset: "10 minutes" });

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const remaining = (await db.query<{ request_key: string }>("select request_key from paid_requests")).map((r) => r.request_key).sort();
    expect(remaining).toEqual([fresh.requestKey, oldBusy.requestKey].sort());
    expect(remaining).not.toContain(oldDone.requestKey);
  });

  it("deletes undone_paid_tries older than 1 day even when no request with that key exists or ever existed", async () => {
    const orphanOld = await addUndoneTry({ requestKey: hexKey(), undoneAgo: "1 day 1 minute" });
    const orphanFresh = await addUndoneTry({ requestKey: hexKey(), undoneAgo: "23 hours 59 minutes" });

    const spendDone = await addSpending({ startedAgo: "2 days", cost: 0 });
    const doneReq = await addPaidRequest({ callId: spendDone, askedAgo: "2 days", busyOffset: "-1 hour", failed: true });
    const doneOldUndo = await addUndoneTry({ requestKey: doneReq.requestKey, undoneAgo: "1 day 1 minute" });

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const remaining = (await db.query<{ request_key: string; try_id: string }>("select request_key, try_id::text from undone_paid_tries"));
    expect(remaining).toEqual([{ request_key: orphanFresh.requestKey, try_id: orphanFresh.tryId }]);
    expect(remaining.map((r) => r.request_key)).not.toContain(orphanOld.requestKey);
    expect(remaining.map((r) => r.request_key)).not.toContain(doneOldUndo.requestKey);
  });

  it("keeps a finished request younger than 1 day so the same request gets its saved answer via paidCall", async () => {
    await db.query("update budget set total_limit = 1000, day_limit = 1000, phone_calls = 5");
    const session = randomUUID();
    const request = randomUUID();
    const run = vi.fn(async () => ({ answer: { name: "Saved item" }, cost: 25 }));
    const later = () => {};

    const first = await paidCall(db, { session, request, service: "closer look", model: "made-up", most: 100, seconds: 10, run, later });
    expect(first).toEqual({ state: "finished", answer: { name: "Saved item" } });
    expect(run).toHaveBeenCalledTimes(1);

    // Move it just inside the 1-day limit.
    await db.query("update paid_requests set asked_at = clock_timestamp() - interval '23 hours 59 minutes'");
    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const second = await paidCall(db, { session, request, service: "closer look", model: "made-up", most: 100, seconds: 10, run, later });
    expect(second).toEqual({ state: "finished", answer: { name: "Saved item" } });
    expect(run).toHaveBeenCalledTimes(1);
    expect((await readBudget()).spent_total).toBe("25");
  });

  it("keeps a busy request however old along with its spending call while old undone tries go", async () => {
    const oldBusySpend = await addSpending({ startedAgo: "2 years", cost: null, reserved: 300 });
    const busyReq = await addPaidRequest({ callId: oldBusySpend, askedAgo: "2 years", busyOffset: "10 minutes", failed: null });
    const busyUndone = await addUndoneTry({ requestKey: busyReq.requestKey, undoneAgo: "2 years" });
    await db.query("update budget set spent_total = 300, spent_today = 300");

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    expect(await db.query("select request_key from paid_requests where request_key = $1", [busyReq.requestKey])).toHaveLength(1);
    expect(await db.query("select id::text from spending where id = $1", [oldBusySpend])).toHaveLength(1);
    expect(await db.query("select try_id::text from undone_paid_tries where request_key = $1 and try_id = $2", [busyUndone.requestKey, busyUndone.tryId])).toEqual([]);
    expect((await readBudget()).spent_total).toBe("300");
  });

  it("treats a retry after cleanup as a new paid call because the old request row is gone", async () => {
    await db.query("update budget set total_limit = 1000, day_limit = 1000, phone_calls = 5");
    const session = randomUUID();
    const request = randomUUID();
    const run = vi.fn(async () => ({ answer: { n: run.mock.calls.length }, cost: 20 }));
    const later = () => {};

    const first = await paidCall(db, { session, request, service: "closer look", model: "made-up", most: 100, seconds: 10, run, later });
    expect(first).toEqual({ state: "finished", answer: { n: 1 } });

    await db.query("update paid_requests set asked_at = clock_timestamp() - interval '1 day 1 minute', busy_until = clock_timestamp() - interval '1 hour'");
    await db.query("select clean_up()");

    const second = await paidCall(db, { session, request, service: "closer look", model: "made-up", most: 100, seconds: 10, run, later });
    expect(second).toEqual({ state: "finished", answer: { n: 2 } });
    expect(run).toHaveBeenCalledTimes(2);
    expect((await readBudget()).spent_total).toBe("40");
  });

  it("handles a late finish_paid_call or late undo_paid_call for deleted rows without changing budget twice or failing loudly", async () => {
    await db.query("update budget set total_limit = 1000, day_limit = 1000, phone_calls = 5");
    const key = hexKey();
    const session = randomUUID();
    const tryId = randomUUID();

    const [begun] = await db.query<{ state: string; call_id: string }>(
      "select state, call_id::text from begin_paid_call($1, $2, 'closer look', 'made-up', 100, 10, $3)",
      [key, session, tryId],
    );
    expect(begun!.state).toBe("go");
    await db.query("select finish_paid_call($1, $2, $3, $4)", [begun!.call_id, 30, false, Buffer.from("ok")]);

    const budgetBeforeCleanup = await readBudget();
    expect(budgetBeforeCleanup.spent_total).toBe("30");

    // Expire paid_requests (keeping spending)
    await db.query("update paid_requests set asked_at = clock_timestamp() - interval '2 days', busy_until = clock_timestamp() - interval '1 hour'");
    await db.query("select clean_up()");
    expect(await db.query("select request_key from paid_requests where request_key = $1", [key])).toEqual([]);

    // Late finish_paid_call with 4 args and late undo_paid_call must not double-change budget or throw.
    await db.query("select finish_paid_call($1, $2, $3, $4)", [begun!.call_id, 30, false, Buffer.from("ok")]);
    await db.query("select undo_paid_call($1, $2)", [key, tryId]);
    expect(await readBudget()).toEqual(budgetBeforeCleanup);

    // Expire spending as well and test late undo_paid_call does not throw or touch budget.
    await resetDay();
    await db.query("update spending set started_at = clock_timestamp() - interval '2 years' where id = $1", [begun!.call_id]);
    await db.query("select clean_up()");
    expect(await db.query("select id::text from spending where id = $1", [begun!.call_id])).toEqual([]);
    await db.query("select undo_paid_call($1, $2)", [key, tryId]);
    expect(await readBudget()).toEqual(budgetBeforeCleanup);
  });

  it("never cascade-deletes a young paid_requests row when its spending row is older than 1 year (foreign key delete order)", async () => {
    const oldSpend = await addSpending({ startedAgo: "1 year 1 day", cost: 40 });
    const youngReq = await addPaidRequest({ callId: oldSpend, askedAgo: "1 hour", busyOffset: "-10 minutes", failed: false, answer: "locked" });

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    expect(await db.query("select request_key from paid_requests where request_key = $1", [youngReq.requestKey])).toHaveLength(1);
    expect(await db.query("select id::text from spending where id = $1", [oldSpend])).toHaveLength(1);
  });

  it("runs clean_up while a paid call is being settled with finish_paid_call, both finish without deadlock", async () => {
    await db.query("update budget set total_limit = 10000, day_limit = 10000, phone_calls = 100");
    const calls: Array<{ key: string; tryId: string; callId: string }> = [];
    for (let i = 0; i < 5; i++) {
      const key = hexKey();
      const tryId = randomUUID();
      const [begun] = await db.query<{ state: string; call_id: string }>(
        "select state, call_id::text from begin_paid_call($1, $2, 'closer look', 'made-up', 100, 10, $3)",
        [key, randomUUID(), tryId],
      );
      expect(begun!.state).toBe("go");
      calls.push({ key, tryId, callId: begun!.call_id });
    }

    // Add old rows so clean_up has real deletes to perform alongside settling.
    const oldSpend = await addSpending({ startedAgo: "2 years", cost: 50 });
    await addPaidRequest({ callId: oldSpend, askedAgo: "2 days", busyOffset: "-1 hour", failed: false, answer: "old" });
    await addUndoneTry({ requestKey: hexKey(), undoneAgo: "2 days" });
    await resetDay();

    const results = await Promise.all([
      db.query<{ cleaned: boolean }>("select clean_up() as cleaned"),
      ...calls.map((c) => db.query("select finish_paid_call($1, $2, $3, $4)", [c.callId, 10, false, Buffer.from("done")])),
      db.query("select undo_paid_call($1, $2)", [hexKey(), randomUUID()]),
    ]);
    expect(results[0]![0]).toEqual({ cleaned: true });
    expect((await readBudget()).spent_total).toBe("50");
    expect(await db.query("select id::text from spending where id = $1", [oldSpend])).toEqual([]);
  });

  it("preserves exactly the rows allowed by SPEC.md and keeps budget unchanged across 200 seeded random rounds", async () => {
    const rng = mulberry32(0x008f3e1d);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
    const chance = (p: number) => rng() < p;

    // Offsets stay at least 1 minute away from exact limits so execution jitter cannot flip a decision.
    const lookAges = [
      { sql: "180 days 10 minutes", old: true },
      { sql: "200 days", old: true },
      { sql: "179 days 23 hours 50 minutes", old: false },
      { sql: "10 days", old: false },
    ] as const;
    const spendAges = [
      { sql: "1 year 10 minutes", old: true },
      { sql: "400 days", old: true },
      { sql: "364 days 23 hours 50 minutes", old: false },
      { sql: "2 days", old: false },
    ] as const;
    const dayAges = [
      { sql: "1 day 10 minutes", old: true },
      { sql: "3 days", old: true },
      { sql: "23 hours 50 minutes", old: false },
      { sql: "2 hours", old: false },
    ] as const;
    const busyOffsets = [
      { sql: "30 minutes", busy: true },
      { sql: "-30 minutes", busy: false },
    ] as const;

    for (let round = 0; round < 200; round++) {
      await db.query("delete from look_twins");
      await db.query("delete from outside_twins");
      await db.query("delete from looks");
      await db.query("delete from paid_requests");
      await db.query("delete from undone_paid_tries");
      await db.query("delete from spending");
      await db.query("delete from password_tries");

      const spentTotal = Math.floor(rng() * 1_000_000);
      const spentToday = Math.floor(rng() * (spentTotal + 1));
      const totalLimit = spentTotal + Math.floor(rng() * 500_000);
      const dayLimit = spentToday + Math.floor(rng() * 500_000);
      const phoneCalls = Math.floor(rng() * 50);
      await db.query(
        "update budget set total_limit = $1, day_limit = $2, phone_calls = $3, spent_total = $4, spent_today = $5, day = (clock_timestamp() at time zone 'utc')::date",
        [totalLimit, dayLimit, phoneCalls, spentTotal, spentToday],
      );
      const budgetBefore = await readBudget();
      await resetDay();

      // 1. Looks, versions, prices, twins.
      type LookInfo = { id: string; old: boolean; checked: boolean; hasCheckedVersion: boolean; hasCheckedPrice: boolean; twinsChecked: boolean };
      const looks: LookInfo[] = [];
      const lookCount = Math.floor(rng() * 5);
      for (let i = 0; i < lookCount; i++) {
        const age = pick(lookAges);
        const checked = chance(0.35);
        const twinsChecked = chance(0.5);
        const id = await addLook({ maker: `M${round}_${i}`, model: `Mod${i}`, createdAgo: age.sql, checked, twinsChecked });
        let hasCheckedVersion = false;
        let hasCheckedPrice = false;
        if (chance(0.5)) {
          const vChecked = chance(0.4);
          hasCheckedVersion = vChecked;
          const vId = await addVersion(id, { s: `${i}` }, vChecked);
          if (chance(0.5)) {
            const pChecked = chance(0.4);
            hasCheckedPrice = pChecked;
            await addPrice(vId, pChecked);
          }
        }
        looks.push({ id, old: age.old, checked, hasCheckedVersion, hasCheckedPrice, twinsChecked });
      }

      const lookExpires = new Map<string, boolean>();
      for (const l of looks) {
        lookExpires.set(l.id, l.old && !l.checked && !l.hasCheckedVersion && !l.hasCheckedPrice);
      }

      const twinPairs: Array<[string, string]> = [];
      for (let i = 0; i < looks.length; i++) {
        for (let j = i + 1; j < looks.length; j++) {
          if (chance(0.4)) {
            const a = BigInt(looks[i]!.id) < BigInt(looks[j]!.id) ? looks[i]!.id : looks[j]!.id;
            const b = a === looks[i]!.id ? looks[j]!.id : looks[i]!.id;
            await db.query("insert into look_twins (look_id, twin_id) values ($1, $2)", [a, b]);
            twinPairs.push([a, b]);
          }
        }
      }

      const lostTwin = new Set<string>();
      for (const [a, b] of twinPairs) {
        if (lookExpires.get(a) || lookExpires.get(b)) {
          lostTwin.add(a);
          lostTwin.add(b);
        }
      }

      const expectedLooks = looks.filter((l) => !lookExpires.get(l.id)).map((l) => l.id).sort();
      const expectedTwins = twinPairs.filter(([a, b]) => !lookExpires.get(a) && !lookExpires.get(b)).map(([a, b]) => `${a}:${b}`).sort();

      // 2. Spending rows.
      type SpendInfo = { id: string; old: boolean };
      const spends: SpendInfo[] = [];
      const spendCount = Math.floor(rng() * 5);
      for (let i = 0; i < spendCount; i++) {
        const age = pick(spendAges);
        const id = await addSpending({ startedAgo: age.sql, cost: chance(0.5) ? null : Math.floor(rng() * 500), reserved: 500 });
        spends.push({ id, old: age.old });
      }

      // 3. Paid requests.
      type ReqInfo = { requestKey: string; callId: string; old: boolean; busy: boolean };
      const reqs: ReqInfo[] = [];
      if (spends.length > 0) {
        const reqCount = Math.floor(rng() * 4);
        for (let i = 0; i < reqCount; i++) {
          const s = pick(spends);
          const age = pick(dayAges);
          const busy = pick(busyOffsets);
          const r = await addPaidRequest({
            callId: s.id,
            askedAgo: age.sql,
            busyOffset: busy.sql,
            failed: chance(0.3) ? null : chance(0.5),
            answer: chance(0.5) ? "enc" : null,
          });
          reqs.push({ requestKey: r.requestKey, callId: s.id, old: age.old, busy: busy.busy });
        }
      }

      const expectedReqs = reqs.filter((r) => !(r.old && !r.busy));
      const keptCallIds = new Set(expectedReqs.map((r) => r.callId));
      const expectedSpends = spends.filter((s) => !s.old || keptCallIds.has(s.id)).map((s) => s.id).sort();

      // 4. Undone paid tries (linked to existing keys and orphan keys).
      type UndoneInfo = { requestKey: string; tryId: string; old: boolean };
      const undones: UndoneInfo[] = [];
      const undoneCount = Math.floor(rng() * 5);
      for (let i = 0; i < undoneCount; i++) {
        const age = pick(dayAges);
        const key = reqs.length > 0 && chance(0.6) ? pick(reqs).requestKey : hexKey();
        const u = await addUndoneTry({ requestKey: key, undoneAgo: age.sql });
        undones.push({ requestKey: u.requestKey, tryId: u.tryId, old: age.old });
      }
      const expectedUndones = undones
        .filter((u) => !u.old)
        .map((u) => `${u.requestKey}:${u.tryId}`)
        .sort();

      // 5. Password tries.
      type TryInfo = { id: string; old: boolean };
      const tries: TryInfo[] = [];
      const tryCount = Math.floor(rng() * 4);
      for (let i = 0; i < tryCount; i++) {
        const age = pick(dayAges);
        const id = await addPasswordTry(`192.0.2.${i + 1}`, age.sql, chance(0.7));
        tries.push({ id, old: age.old });
      }
      const expectedTries = tries.filter((t) => !t.old).map((t) => t.id).sort();

      const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
      expect(res!.cleaned, `round ${round}`).toBe(true);

      const actualLooksRows = await db.query<{ id: string; twins_checked_at: string | null }>("select id::text, twins_checked_at::text from looks order by id");
      expect(actualLooksRows.map((r) => r.id).sort(), `round ${round} looks`).toEqual(expectedLooks);
      for (const l of looks) {
        if (!lookExpires.get(l.id) && lostTwin.has(l.id)) {
          const row = actualLooksRows.find((r) => r.id === l.id);
          expect(row?.twins_checked_at, `round ${round} look ${l.id} twins_checked_at`).toBeNull();
        }
      }

      const actualTwins = (await db.query<{ look_id: string; twin_id: string }>("select look_id::text, twin_id::text from look_twins"))
        .map((r) => `${r.look_id}:${r.twin_id}`).sort();
      expect(actualTwins, `round ${round} look_twins`).toEqual(expectedTwins);

      const actualReqs = (await db.query<{ request_key: string }>("select request_key from paid_requests")).map((r) => r.request_key).sort();
      expect(actualReqs, `round ${round} paid_requests`).toEqual(expectedReqs.map((r) => r.requestKey).sort());

      const actualSpends = (await db.query<{ id: string }>("select id::text from spending")).map((r) => r.id).sort();
      expect(actualSpends, `round ${round} spending`).toEqual(expectedSpends);

      const actualUndones = (await db.query<{ request_key: string; try_id: string }>("select request_key, try_id::text from undone_paid_tries"))
        .map((r) => `${r.request_key}:${r.try_id}`).sort();
      expect(actualUndones, `round ${round} undone_paid_tries`).toEqual(expectedUndones);

      const actualTries = (await db.query<{ id: string }>("select id::text from password_tries")).map((r) => r.id).sort();
      expect(actualTries, `round ${round} password_tries`).toEqual(expectedTries);

      expect(await readBudget(), `round ${round} budget`).toEqual(budgetBefore);
    }
  }, 15_000);

  it("runs once per UTC day and runs again the next day", async () => {
    const firstOld = await addPasswordTry("192.0.2.10", "2 days");
    const [first] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(first!.cleaned).toBe(true);
    expect(await lastDay()).toBe(await todayUtc());
    expect(await db.query("select id::text from password_tries where id = $1", [firstOld])).toEqual([]);

    const secondOld = await addPasswordTry("192.0.2.11", "2 days");
    const [second] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(second!.cleaned).toBe(false);
    expect(await db.query("select id::text from password_tries where id = $1", [secondOld])).toHaveLength(1);

    await resetDay();
    const [nextDay] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(nextDay!.cleaned).toBe(true);
    expect(await db.query("select id::text from password_tries where id = $1", [secondOld])).toEqual([]);
  });

  it("lets only one of twenty concurrent calls do the work", async () => {
    await addPasswordTry("192.0.2.20", "2 days");
    const results = await Promise.all(
      Array.from({ length: 20 }, () => db.query<{ cleaned: boolean }>("select clean_up() as cleaned")),
    );
    const cleanedFlags = results.map((r) => r[0]!.cleaned);
    expect(cleanedFlags.filter(Boolean)).toHaveLength(1);
    expect(cleanedFlags.filter((v) => !v)).toHaveLength(19);
  });

  it("deletes nothing and does not mark the day when an error happens mid-cleanup", async () => {
    const fresh = await testDb();
    await fresh.query("update cleanups set last_day = (clock_timestamp() at time zone 'utc')::date - 1");
    const beforeDay = (await fresh.query<{ last_day: string }>("select last_day::text from cleanups"))[0]!.last_day;

    const [look] = await fresh.query<{ id: string }>(
      "insert into looks (category, maker, model, created_at) values ('phone', 'Fail', 'Test', clock_timestamp() - interval '200 days') returning id::text",
    );
    await fresh.query(
      "insert into password_tries (address, tried_at, wrong) values ('192.0.2.30', clock_timestamp() - interval '2 days', true)",
    );
    await fresh.query(`
      create function fail_on_tries_delete() returns trigger language plpgsql as $$
      begin
        raise exception 'simulated failure';
      end $$
    `);
    await fresh.query(`
      create trigger fail_cleanup before delete on password_tries for each row execute function fail_on_tries_delete()
    `);

    await expect(fresh.query("select clean_up()")).rejects.toThrow("simulated failure");
    expect((await fresh.query<{ last_day: string }>("select last_day::text from cleanups"))[0]!.last_day).toBe(beforeDay);
    expect(await fresh.query("select id::text from looks where id = $1", [look!.id])).toHaveLength(1);
  });

  it.each(["version", "price", "look"] as const)(
    "keeps a %s checked in another transaction while clean_up() runs, and deletes other expired looks",
    async (kind) => {
      const targetLook = await addLook({ maker: "Race", model: `Keep-${kind}`, createdAgo: "200 days" });
      const targetVersion = await addVersion(targetLook);
      const targetPrice = await addPrice(targetVersion);
      const plainExpired = await addLook({ maker: "Race", model: `Drop-${kind}`, createdAgo: "200 days" });

      const checkStep: readonly [string, unknown[]] =
        kind === "version"
          ? ["update versions set checked_at = clock_timestamp() where id = $1", [targetVersion]]
          : kind === "price"
            ? ["update prices set checked_at = clock_timestamp() where id = $1", [targetPrice]]
            : ["update looks set checked_at = clock_timestamp() where id = $1", [targetLook]];

      const writer = together(db, [checkStep, ["select pg_sleep(1)"]]);
      await sleep(300);
      const cleanup = db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
      const [, [res]] = await Promise.all([writer, cleanup]);

      expect(res!.cleaned).toBe(true);
      expect(await db.query("select id::text from looks where id = $1", [targetLook])).toHaveLength(1);
      if (kind === "version") {
        expect(await db.query("select id::text from versions where id = $1 and checked_at is not null", [targetVersion])).toHaveLength(1);
      } else if (kind === "price") {
        expect(await db.query("select id::text from prices where id = $1 and checked_at is not null", [targetPrice])).toHaveLength(1);
      }
      expect(await db.query("select id::text from looks where id = $1", [plainExpired])).toEqual([]);
    },
  );

  it("finishes cleanly when clean_up() runs alongside a transaction holding CATALOGUE_LOCK that updates a price then its look", async () => {
    const targetLook = await addLook({ maker: "Bulk", model: "Keep", createdAgo: "200 days" });
    const targetVersion = await addVersion(targetLook);
    const targetPrice = await addPrice(targetVersion);
    const plainExpired = await addLook({ maker: "Bulk", model: "Drop", createdAgo: "200 days" });

    const bulk = together(db, [
      ["select pg_advisory_xact_lock($1)", [CATALOGUE_LOCK]],
      ["update prices set checked_at = clock_timestamp() where id = $1", [targetPrice]],
      ["select pg_sleep(1)"],
      ["update looks set checked_at = clock_timestamp() where id = $1", [targetLook]],
    ]);
    await sleep(300);
    const cleanup = db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    const [, [res]] = await Promise.all([bulk, cleanup]);

    expect(res!.cleaned).toBe(true);
    expect(await db.query("select id::text from looks where id = $1", [targetLook])).toHaveLength(1);
    expect(await db.query("select id::text from prices where id = $1 and checked_at is not null", [targetPrice])).toHaveLength(1);
    expect(await db.query("select id::text from looks where id = $1", [plainExpired])).toEqual([]);
  });
});

describe("runCleanup helper", () => {
  it("runs clean_up() and logs errors without throwing", async () => {
    const { runCleanup } = await import("@/server/cleanup");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await runCleanup(() => db)).toBe(true);
    expect(await runCleanup(() => db)).toBe(false);
    expect(await runCleanup(() => ({ query: () => Promise.reject(new Error("db down")) }))).toBe(false);
    expect(log).toHaveBeenCalledWith("The door stays shut:", "db down");
    log.mockRestore();
  });
});

describe("GET /api/health", () => {
  it("answers without waiting for cleanup, and still answers ok when cleanup fails", async () => {
    vi.resetModules();
    const afterTasks: Array<() => unknown> = [];
    let releaseCleanup = () => {};
    const slowCleanup = new Promise<boolean>((resolve) => {
      releaseCleanup = () => resolve(true);
    });
    const runCleanupMock = vi.fn(() => slowCleanup);

    vi.doMock("next/server", async (importOriginal) => {
      const actual = await importOriginal<typeof import("next/server")>();
      return { ...actual, after: (fn: () => unknown) => { afterTasks.push(fn); } };
    });
    vi.doMock("@/lib/config", () => ({ readConfig: () => ({}) }));
    vi.doMock("@/server/auth/door", () => ({
      withDoor: (handler: (req: NextRequest, session: { id: string; version: string }) => Response | Promise<Response>) =>
        (req: NextRequest) => handler(req, { id: "s1", version: "v1" }),
      logProblem: vi.fn(),
    }));
    vi.doMock("@/server/cleanup", () => ({ runCleanup: runCleanupMock }));

    const { GET } = await import("@/app/api/health/route");
    const response = await GET(new NextRequest("http://localhost/api/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(runCleanupMock).not.toHaveBeenCalled();
    expect(afterTasks).toHaveLength(1);

    const taskPromise = Promise.resolve(afterTasks[0]!());
    expect(runCleanupMock).toHaveBeenCalledOnce();
    releaseCleanup();
    await taskPromise;

    afterTasks.length = 0;
    runCleanupMock.mockResolvedValueOnce(false);
    const second = await GET(new NextRequest("http://localhost/api/health"));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true });
    await Promise.resolve(afterTasks[0]!());
    expect(runCleanupMock).toHaveBeenCalledTimes(2);
  });
});
