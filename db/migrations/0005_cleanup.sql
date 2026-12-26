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
  expiring_looks bigint[];
begin
  update cleanups set last_day = today where last_day < today;
  if not found then
    return false;
  end if;

  -- Unchecked looks older than 180 days with no checked versions or prices.
  -- Lock the expiring rows once and reuse that list for both deletes so a look
  -- checked concurrently stays with its twins.
  -- look_twins uses ON DELETE RESTRICT, so delete those rows first; forget_twins_check
  -- resets twins_checked_at on any surviving twin to null ("nobody knows").
  -- Other children (versions, prices, outside_twins, reference_pictures,
  -- fingerprints_models_1, name_fingerprints_models_1) cascade away.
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
    for update of l
  ) into expiring_looks;

  if cardinality(expiring_looks) > 0 then
    delete from look_twins
    where look_id = any(expiring_looks) or twin_id = any(expiring_looks);

    delete from looks
    where id = any(expiring_looks);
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

  -- Undone try marks older than 1 day go whether or not a request with that key exists,
  -- except for requests that are still busy.
  delete from undone_paid_tries u
  where u.undone_at < now_at - interval '1 day'
    and not exists (select from paid_requests q where q.request_key = u.request_key and q.busy_until > now_at);

  -- Password attempts older than 1 day (skips locked rows).
  perform public.forget_old_tries(now_at);

  return true;
end $$;
