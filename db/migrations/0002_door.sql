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

-- Works out when a block from ten tries within 15 minutes ends.
-- When include_checking is true, active tries being compared count as if they were wrong too.
create function public.password_block_until(from_address text, include_checking boolean) returns timestamptz
language sql stable as $$
  select max(t.tried_at) + interval '15 minutes'
  from (
    select p.tried_at, lag(p.tried_at, 9) over (order by p.tried_at, p.id) as ninth_before
    from password_tries p
    where p.address = from_address
      and (p.wrong or (include_checking and p.tried_at > clock_timestamp() - interval '40 seconds'))
      and p.tried_at > clock_timestamp() - interval '30 minutes'
  ) t
  where t.tried_at - t.ninth_before < interval '15 minutes'
$$;

-- Reserves a try before the password is checked, so many guesses at once cannot slip past the limit.
-- Only wrong tries block. When wrong tries plus active ones being compared would block, must_wait is true.
-- Removes tries older than one day, and tries from any address still "being compared" after 40 seconds.
create function public.begin_password_try(from_address text)
returns table (try_id bigint, password_hash text, version uuid, blocked_seconds integer, tries_everywhere integer, must_wait boolean)
language plpgsql as $$
declare
  blocked_until timestamptz;
begin
  must_wait := false;
  delete from password_tries
  where id in (
    select p.id from password_tries p
    where p.tried_at < clock_timestamp() - interval '1 day'
       or (not p.wrong and p.tried_at <= clock_timestamp() - interval '40 seconds')
    for update skip locked
  );

  perform pg_advisory_xact_lock(hashtextextended('password try from ' || from_address, 0));

  blocked_until := password_block_until(from_address, false);
  if blocked_until > clock_timestamp() then
    blocked_seconds := ceil(extract(epoch from blocked_until - clock_timestamp()));
    return next;
    return;
  end if;

  select d.password_hash, d.version into begin_password_try.password_hash, begin_password_try.version from door d;
  if not found then -- without a password there is nothing to try
    return next;
    return;
  end if;

  if password_block_until(from_address, true) > clock_timestamp() then
    must_wait := true;
    return next;
    return;
  end if;

  insert into password_tries (address) values (from_address) returning id into try_id;
  select count(*) into tries_everywhere
  from password_tries p
  where (p.wrong and p.tried_at > clock_timestamp() - interval '15 minutes')
     or (not p.wrong and p.tried_at > clock_timestamp() - interval '40 seconds');
  return next;
end $$;

-- Finishes a reserved try: marks it wrong, or removes it. Returns true only if it was still waiting and under 40 seconds old.
create function public.finish_password_try(p_try_id bigint, was_wrong boolean) returns boolean
language plpgsql as $$
declare
  finished integer;
begin
  if was_wrong then
    update password_tries set wrong = true where id = p_try_id and not wrong and tried_at > clock_timestamp() - interval '40 seconds';
  else
    delete from password_tries where id = p_try_id and not wrong and tried_at > clock_timestamp() - interval '40 seconds';
  end if;
  get diagnostics finished = row_count;
  return finished = 1;
end $$;

-- Checks whether a session's key version is still current, and clears tries older than one day.
create function public.check_session(session_version uuid) returns boolean
language plpgsql as $$
begin
  delete from password_tries
  where id in (
    select p.id from password_tries p
    where p.tried_at < clock_timestamp() - interval '1 day'
    for update skip locked
  );
  return exists (select 1 from door where version = session_version);
end $$;
