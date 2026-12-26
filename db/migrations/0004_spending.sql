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
  started_at timestamptz not null default clock_timestamp(),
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
  asked_at timestamptz not null default clock_timestamp(),
  calls integer not null default 1,
  busy_until timestamptz not null,
  answer bytea -- locked with a key that only the phone knows
);
create index on paid_requests (session_id, asked_at);

-- Reserves the most a call can cost, before it is made. The lock on the budget row lets one call through at a time,
-- so taps at the same moment cannot both take the last of the money.
create function public.begin_paid_call(p_key text, p_session uuid, p_service text, p_model text, p_most bigint, p_seconds integer)
returns table (state text, call_id bigint, answer bytea)
language plpgsql as $$
declare
  b budget;
  r paid_requests;
  today date;
begin
  select * into strict b from budget for update;
  today := (clock_timestamp() at time zone 'utc')::date;
  select * into r from paid_requests q where q.request_key = p_key;
  if r.answer is not null then
    return query select 'finished', r.call_id, r.answer;
    return;
  elsif r.busy_until > clock_timestamp() then
    return query select 'busy', r.call_id, null::bytea;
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
  insert into spending (service, model, reserved) values (p_service, p_model, p_most) returning id into call_id;
  insert into paid_requests as q (request_key, session_id, call_id, busy_until)
  values (p_key, p_session, begin_paid_call.call_id, clock_timestamp() + make_interval(secs => p_seconds))
  on conflict (request_key) do update
  set call_id = excluded.call_id, asked_at = excluded.asked_at, calls = q.calls + 1, busy_until = excluded.busy_until;
  state := 'go';
  return next;
end $$;

-- Ends a call. An unknown cost (null) leaves the whole reservation counted. The lead can fill it in later the same way.
create function public.finish_paid_call(p_call bigint, p_cost bigint, p_answer bytea default null) returns void
language plpgsql as $$
declare
  s spending;
begin
  perform from budget for update;
  select * into strict s from spending where id = p_call;
  if s.cost is not null then
    raise exception 'The cost of call % is already known', p_call;
  end if;
  if p_cost is not null then
    update spending set cost = p_cost where id = p_call;
    update budget set
      spent_total = spent_total - s.reserved + p_cost,
      spent_today = spent_today - case when day = (s.started_at at time zone 'utc')::date then s.reserved - p_cost else 0 end;
  end if;
  update paid_requests set answer = p_answer, busy_until = clock_timestamp() where call_id = p_call and answer is null;
end $$;
