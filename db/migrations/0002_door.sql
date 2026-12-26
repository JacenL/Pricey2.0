-- The shared password and the tries at it (S6.1, S6.2). See docs/decisions/0004-door-and-secrets.md.
create table door (
  only_row boolean primary key default true check (only_row),
  password_hash text not null,
  -- Every session names the version it was made under. A new password gets a new one, which signs everyone out.
  version uuid not null default gen_random_uuid(),
  changed_at timestamptz not null default now()
);

create function public.set_password(new_hash text) returns void
language sql as $$
  insert into door (password_hash) values (new_hash)
  on conflict (only_row) do update set password_hash = excluded.password_hash, version = gen_random_uuid(), changed_at = now()
$$;

-- Wrong tries, and tries still being checked. Kept for one day.
create table password_tries (
  id bigint generated always as identity primary key,
  address text not null,
  tried_at timestamptz not null default clock_timestamp(),
  wrong boolean not null default false
);
create index on password_tries (address, tried_at);
create index on password_tries (tried_at);
create index on password_tries (tried_at) where not wrong;
create index on password_tries (tried_at) where wrong;

-- Works out when a block from ten tries within 15 minutes ends.
-- When include_checking is true, active tries being compared count as if they were wrong too.
create function public.password_block_until(from_address text, include_checking boolean, checked_at timestamptz) returns timestamptz
language sql stable as $$
  select max(t.tried_at) + interval '15 minutes'
  from (
    select p.tried_at, lag(p.tried_at, 9) over (order by p.tried_at, p.id) as ninth_before
    from password_tries p
    where p.address = from_address
      and (p.wrong or (include_checking and p.tried_at > checked_at - interval '40 seconds'))
      and p.tried_at > checked_at - interval '30 minutes'
  ) t
  where t.tried_at - t.ninth_before < interval '15 minutes'
$$;

-- The functions a visitor calls have enable_seqscan off. They search tries by index only, whatever the database
-- expects to find, so stored tries never slow down a page.

-- Tries are kept for one day. Each call removes the 500 oldest, so clearing up after a flood never holds up a page.
-- Rows that another request is working on are skipped, so nobody waits.
create function public.forget_old_tries(checked_at timestamptz) returns void
language sql as $$
  delete from password_tries where id = any(array(
    select p.id from password_tries p
    where p.tried_at < checked_at - interval '1 day'
    order by p.tried_at limit 500
    for update skip locked
  ))
$$;

-- Reserves a try before the password is checked, so many guesses at once cannot slip past the limit.
-- Only wrong tries block. When wrong tries plus active ones being compared would block, must_wait is true.
-- Removes tries older than one day, and tries from any address still "being compared" after 40 seconds.
create function public.begin_password_try(from_address text)
returns table (try_id bigint, password_hash text, version uuid, blocked_seconds integer, tries_everywhere integer, must_wait boolean)
language plpgsql set enable_seqscan = off as $$
declare
  checked_at timestamptz;
  blocked_until timestamptz;
begin
  must_wait := false;
  perform pg_advisory_xact_lock(hashtextextended('password try from ' || from_address, 0));
  checked_at := clock_timestamp();
  -- After the lock, because finish_password_try waits for a row while it holds the lock of its address.
  perform forget_old_tries(checked_at);
  delete from password_tries where id = any(array(
    select p.id from password_tries p
    where not p.wrong and p.tried_at <= checked_at - interval '40 seconds'
    order by p.tried_at limit 500
    for update skip locked
  ));

  blocked_until := password_block_until(from_address, false, checked_at);
  if blocked_until > checked_at then
    blocked_seconds := ceil(extract(epoch from blocked_until - checked_at));
    return next;
    return;
  end if;

  select d.password_hash, d.version into begin_password_try.password_hash, begin_password_try.version from door d;
  if not found then -- without a password there is nothing to try
    return next;
    return;
  end if;

  if password_block_until(from_address, true, checked_at) > checked_at then
    must_wait := true;
    return next;
    return;
  end if;

  insert into password_tries (address, tried_at) values (from_address, checked_at) returning id into try_id;
  -- Delay caps at 100 tries (5 seconds), so stop counting there instead of scanning the whole table.
  select (
    select count(*) from (select 1 from password_tries p where p.wrong and p.tried_at > checked_at - interval '15 minutes' order by p.tried_at desc limit 100) w
  ) + (
    select count(*) from (select 1 from password_tries p where not p.wrong and p.tried_at > checked_at - interval '40 seconds' order by p.tried_at desc limit 100) c
  ) into tries_everywhere;
  return next;
end $$;

-- Finishes a reserved try: marks it wrong, or removes it. Returns true only if it was still waiting and under 40 seconds old.
-- A right password must also still be the current one, because it may have changed during the check.
-- It takes the same lock as begin_password_try, so the next try from this address sees either all of this or nothing.
create function public.finish_password_try(p_try_id bigint, was_wrong boolean, tried_version uuid) returns boolean
language plpgsql set enable_seqscan = off as $$
declare
  from_address text := (select address from password_tries where id = p_try_id);
  checked_at timestamptz;
  finished integer;
begin
  if from_address is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('password try from ' || from_address, 0));
  checked_at := clock_timestamp();
  if was_wrong then
    update password_tries set wrong = true where id = p_try_id and not wrong and tried_at > checked_at - interval '40 seconds';
  else
    delete from password_tries where id = p_try_id and not wrong and tried_at > checked_at - interval '40 seconds';
  end if;
  get diagnostics finished = row_count;
  return finished = 1 and (was_wrong or exists (select 1 from door d where d.version = tried_version));
end $$;

-- Checks whether a session's key version is still current, and clears tries older than one day.
create function public.check_session(session_version uuid) returns boolean
language plpgsql set enable_seqscan = off as $$
begin
  perform forget_old_tries(statement_timestamp());
  return exists (select 1 from door where version = session_version);
end $$;
