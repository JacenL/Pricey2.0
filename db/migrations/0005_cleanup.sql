-- Daily automatic deletion of old data promised in SPEC.md ("Data").

-- One row holding the last UTC day cleanup ran. Starts far in the past so the first call runs.
create table cleanups (
  only_row boolean primary key default true check (only_row),
  last_day date not null default date '2000-01-01'
);
insert into cleanups default values;

-- Index-friendly lookups for cleanup (spending.started_at, undone_paid_tries.undone_at and
-- password_tries.tried_at are already indexed).
create index on looks (created_at) where checked_at is null;
create index on paid_requests (asked_at);

-- Runs at most once per UTC day. One conditional update locks the single row so concurrent callers skip it.
-- Everything runs in the caller's transaction, so a failure rolls back both the deletes and the day mark.
create function public.clean_up() returns boolean
language plpgsql as $$
declare
  now_at timestamptz := clock_timestamp();
  today date := (now_at at time zone 'utc')::date;
  candidate_looks bigint[];
  locked_versions bigint[];
  expiring_looks bigint[];
begin
  update cleanups set last_day = today where last_day < today;
  if not found then
    return false;
  end if;

  -- Same advisory lock as CATALOGUE_LOCK in src/catalogue/add.ts (7003003). The bulk tool writes
  -- versions and prices first and updates the look last in one transaction; taking this lock right
  -- after marking the day keeps clean_up() and the bulk tool from deadlocking.
  perform pg_advisory_xact_lock(7003003);

  -- Unchecked looks older than 180 days with no checked versions or prices.
  -- Keep the row locks to protect against a change made by hand (without CATALOGUE_LOCK).
  -- Each step is its own statement so it sees anything committed meanwhile:
  --   a. lock candidate looks (for update, ordered by id), stopping new versions via the FK;
  --   b. lock their versions, then those versions' prices (both for update, ordered by id);
  --   c. re-select from the locked looks where look, versions and prices are still unchecked;
  --   d. delete look_twins (ON DELETE RESTRICT) then looks for that second list only.
  select array(
    select l.id
    from looks l
    where l.checked_at is null
      and l.created_at < now_at - interval '180 days'
      and not exists (
        select from versions v
        where v.look_id = l.id
          and (
            v.checked_at is not null
            or exists (select from prices p where p.version_id = v.id and p.checked_at is not null)
          )
      )
    order by l.id
    for update of l
  ) into candidate_looks;

  if cardinality(candidate_looks) > 0 then
    select array(
      select v.id
      from versions v
      where v.look_id = any(candidate_looks)
      order by v.id
      for update of v
    ) into locked_versions;

    if cardinality(locked_versions) > 0 then
      perform p.id
      from prices p
      where p.version_id = any(locked_versions)
      order by p.id
      for update of p;
    end if;

    select array(
      select l.id
      from looks l
      where l.id = any(candidate_looks)
        and l.checked_at is null
        and not exists (
          select from versions v
          where v.look_id = l.id
            and (
              v.checked_at is not null
              or exists (select from prices p where p.version_id = v.id and p.checked_at is not null)
            )
        )
      order by l.id
    ) into expiring_looks;

    if cardinality(expiring_looks) > 0 then
      delete from look_twins
      where look_id = any(expiring_looks) or twin_id = any(expiring_looks);

      delete from looks
      where id = any(expiring_looks);
    end if;
  end if;

  -- Lock budget first, matching begin_paid_call, finish_paid_call and undo_paid_call,
  -- so cleanup can never deadlock with a paid call being started, settled or undone.
  perform from budget for update;

  -- Paid lookup answers older than 1 day that are no longer busy.
  delete from paid_requests
  where asked_at < now_at - interval '1 day'
    and busy_until <= now_at;

  -- Spending records older than 1 year, including unknown-cost (null) calls that never ended.
  -- Any call still referenced by a remaining paid_requests row (young or busy) stays so
  -- the foreign key ON DELETE CASCADE never removes it. Totals in budget are never changed
  -- here, because an unknown cost already counts in full as its reservation.
  delete from spending s
  where s.started_at < now_at - interval '1 year'
    and not exists (select from paid_requests q where q.call_id = s.id);

  -- Undone try marks older than 1 day always go, whether or not a request with that key exists or is busy.
  delete from undone_paid_tries
  where undone_at < now_at - interval '1 day';

  -- Password attempts older than 1 day (skips locked rows).
  perform public.forget_old_tries(now_at);

  return true;
end $$;
