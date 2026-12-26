-- The spending limits and the record of every paid call (S6.3, S3.8). See docs/decisions/0007-spending.md.
-- All amounts are in millionths of a dollar.

-- One row. Nothing can be spent until the lead sets the limits, and a day limit of 0 pauses all paid calls.
create table budget (
  only_row boolean primary key default true check (only_row),
  total_limit bigint not null default 0 check (total_limit >= 0),
  day_limit bigint not null default 0 check (day_limit >= 0),
  phone_calls integer not null default 0 check (phone_calls >= 0), -- paid calls one phone may make in a day
  spent_total bigint not null default 0 check (spent_total >= 0),  -- kept here, because old records are deleted
  day date not null default (now() at time zone 'utc')::date,
  spent_today bigint not null default 0 check (spent_today >= 0)
);
insert into budget default values;

-- Kept for one year. Until the cost is known, the whole reservation counts as spent.
create table spending (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  day date not null, -- the day whose limit it counted against, so settling it later changes no other day
  service text not null check (service in ('closer look', 'price search')),
  model text not null,
  reserved bigint not null check (reserved > 0),
  cost bigint check (cost >= 0)
);
create index on spending (started_at);

-- What one phone asked for, so asking again gives the same answer and pays nothing. Kept for one day.
create table paid_requests (
  request_key text primary key check (request_key ~ '^[0-9a-f]{64}$'),
  session_id uuid not null,
  call_id bigint not null references spending on delete cascade,
  try_id uuid not null,
  asked_at timestamptz not null,
  calls integer not null default 1, -- how many calls it made on the day of asked_at
  busy_until timestamptz not null,
  failed boolean, -- true: the call failed, so it may be made again. False: it finished. Null: nobody wrote down how it ended
  answer bytea -- locked with a key that only the phone knows
);
create index on paid_requests (session_id, asked_at);

-- Tries that were undone before begin_paid_call arrived, so a late begin reserves nothing. Deleted with old requests.
create table undone_paid_tries (
  request_key text not null check (request_key ~ '^[0-9a-f]{64}$'),
  try_id uuid not null,
  undone_at timestamptz not null,
  primary key (request_key, try_id)
);
create index on undone_paid_tries (undone_at);

-- Reserves the most a call can cost, before it is made. The lock on the budget row lets one call through at a time,
-- so taps at the same moment cannot both take the last of the money.
create function public.begin_paid_call(p_key text, p_session uuid, p_service text, p_model text, p_most bigint, p_seconds integer, p_try uuid)
returns table (state text, call_id bigint, answer bytea)
language plpgsql as $$
declare
  b budget;
  r paid_requests;
  at timestamptz;
  today date;
begin
  select * into strict b from budget for update;
  -- Read once and after the lock, so everything here belongs to one day. Never before the day in the books: a clock that
  -- goes back over midnight would start that day, and its limit, a second time.
  at := greatest(clock_timestamp(), b.day::timestamp at time zone 'utc');
  today := (at at time zone 'utc')::date;
  if exists (select from undone_paid_tries u where u.request_key = p_key and u.try_id = p_try) then
    return query select 'lost', null::bigint, null::bytea;
    return;
  end if;
  select * into r from paid_requests q where q.request_key = p_key;
  if r.answer is not null then
    return query select 'finished', r.call_id, r.answer;
    return;
  elsif r.failed is null and r.busy_until > at then
    return query select 'busy', r.call_id, null::bytea;
    return;
  elsif r.failed is distinct from true and r.request_key is not null then
    return query select 'lost', r.call_id, null::bytea; -- it may have been paid for, so it is never made again
    return;
  end if;

  if b.phone_calls <= (select coalesce(sum(q.calls), 0) from paid_requests q where q.session_id = p_session and q.asked_at >= today::timestamp at time zone 'utc') then
    return query select 'phone limit', null::bigint, null::bytea;
    return;
  end if;
  if b.day <> today then
    b.spent_today := 0;
  end if;
  if b.spent_today + p_most > b.day_limit or b.spent_total + p_most > b.total_limit then
    return query select 'paused', null::bigint, null::bytea;
    return;
  end if;

  update budget set day = today, spent_today = b.spent_today + p_most, spent_total = b.spent_total + p_most;
  insert into spending (started_at, day, service, model, reserved) values (at, today, p_service, p_model, p_most) returning id into call_id;
  insert into paid_requests as q (request_key, session_id, call_id, try_id, asked_at, busy_until)
  values (p_key, p_session, begin_paid_call.call_id, p_try, at, at + make_interval(secs => p_seconds))
  on conflict (request_key) do update
  set call_id = excluded.call_id, try_id = excluded.try_id, asked_at = excluded.asked_at, busy_until = excluded.busy_until, failed = null,
    calls = 1 + case when (q.asked_at at time zone 'utc')::date = today then q.calls else 0 end;
  state := 'go';
  return next;
end $$;

-- Ends a call. An unknown cost (null) leaves the whole reservation counted. The app gives p_failed, and may do so twice:
-- the first time counts.
-- The lead can fill in an unknown cost later without p_failed, which leaves the request as it is. Not while the call may
-- still answer: another call could spend that money, and the answer would then cost it a second time.
create function public.finish_paid_call(p_call bigint, p_cost bigint, p_failed boolean default null, p_answer bytea default null) returns void
language plpgsql as $$
declare
  s spending;
begin
  perform from budget for update;
  select * into strict s from spending where id = p_call;
  if s.cost is not null and p_failed is null then
    raise exception 'The cost of call % is already known', p_call;
  end if;
  if p_failed is null and exists (select from paid_requests where call_id = p_call and failed is null and asked_at > clock_timestamp() - interval '1 day') then
    raise exception 'Call % may still answer. Wait until a day after it began', p_call;
  end if;
  if p_cost is not null and s.cost is null then
    update spending set cost = p_cost where id = p_call;
    update budget set
      spent_total = spent_total - s.reserved + p_cost,
      spent_today = spent_today - case when day = s.day then s.reserved - p_cost else 0 end;
  end if;
  if p_failed is not null then
    update paid_requests set failed = p_failed, answer = p_answer where call_id = p_call and failed is null;
  end if;
end $$;

-- Undoes a reservation whose reply was lost or came too late, before any call was made.
-- Leaves a mark for p_try when the request does not have it yet, so a late begin_paid_call reserves nothing.
create function public.undo_paid_call(p_key text, p_try uuid) returns void
language plpgsql as $$
declare
  r paid_requests;
  s spending;
  gave_back bigint;
begin
  perform from budget for update;
  select * into r from paid_requests q where q.request_key = p_key and q.try_id = p_try;
  if not found then
    insert into undone_paid_tries (request_key, try_id, undone_at)
    values (p_key, p_try, clock_timestamp())
    on conflict do nothing;
    return;
  end if;
  if r.failed is not null then
    return;
  end if;
  select * into strict s from spending where id = r.call_id;
  gave_back := coalesce(s.cost, s.reserved);
  update spending set cost = 0 where id = s.id;
  update budget set
    spent_total = spent_total - gave_back,
    spent_today = spent_today - case when day = s.day then gave_back else 0 end;
  update paid_requests set failed = true, calls = calls - 1 where request_key = p_key and try_id = p_try;
end $$;
