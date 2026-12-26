import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { fingerprint, testDb } from "./test-db";

let db: Db;
beforeAll(async () => { db = await testDb(); });

const resetDay = () => db.query("update cleanups set last_day = (clock_timestamp() at time zone 'utc')::date - 1");
const todayUtc = async () => (await db.query<{ today: string }>("select (clock_timestamp() at time zone 'utc')::date::text as today"))[0]!.today;
const lastDay = async () => (await db.query<{ last_day: string }>("select last_day::text from cleanups"))[0]!.last_day;

const hexKey = () => randomBytes(32).toString("hex");
const sha256 = () => randomBytes(32).toString("hex");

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

async function addSpending(opts: { startedAgo: string; cost: number | null; reserved?: number }) {
  const [row] = await db.query<{ id: string }>(
    `insert into spending (started_at, service, model, reserved, cost)
     values (clock_timestamp() - $1::interval, 'closer look', 'made-up', $2, $3)
     returning id::text`,
    [opts.startedAgo, opts.reserved ?? 100, opts.cost],
  );
  return row!.id;
}

async function addPaidRequest(opts: { callId: string; askedAgo: string; busyOffset: string; answer?: string | null }) {
  const key = hexKey();
  await db.query(
    `insert into paid_requests (request_key, session_id, call_id, asked_at, busy_until, answer)
     values ($1, $2, $3, clock_timestamp() - $4::interval, clock_timestamp() + $5::interval, $6)`,
    [key, randomUUID(), opts.callId, opts.askedAgo, opts.busyOffset, opts.answer ? Buffer.from(opts.answer) : null],
  );
  return key;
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

beforeEach(async () => {
  await db.query("delete from look_twins");
  await db.query("delete from outside_twins");
  await db.query("delete from looks");
  await db.query("delete from paid_requests");
  await db.query("delete from spending");
  await db.query("delete from password_tries");
  await db.query("update budget set spent_total = 0, spent_today = 0, day = (clock_timestamp() at time zone 'utc')::date");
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

    const oldDone = await addPaidRequest({ callId: spendOldDone, askedAgo: "1 day 1 minute", busyOffset: "-1 hour", answer: "locked" });
    const fresh = await addPaidRequest({ callId: spendFresh, askedAgo: "23 hours 59 minutes", busyOffset: "-1 hour", answer: "locked" });
    const oldBusy = await addPaidRequest({ callId: spendOldBusy, askedAgo: "1 day 1 minute", busyOffset: "10 minutes" });

    const [res] = await db.query<{ cleaned: boolean }>("select clean_up() as cleaned");
    expect(res!.cleaned).toBe(true);

    const remaining = (await db.query<{ request_key: string }>("select request_key from paid_requests")).map((r) => r.request_key).sort();
    expect(remaining).toEqual([fresh, oldBusy].sort());
    expect(remaining).not.toContain(oldDone);
  });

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
