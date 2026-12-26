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
  tried_at timestamptz not null default clock_timestamp()
);
create index on password_tries (address, tried_at);
create index on password_tries (tried_at);

-- Counts the try before the password is checked, so many guesses at once cannot slip past the limit.
-- The tenth wrong try within 15 minutes blocks the address for the next 15 minutes.
create function public.begin_password_try(from_address text)
returns table (try_id bigint, password_hash text, version uuid, blocked_seconds integer, tries_everywhere integer)
language plpgsql as $$
declare
  blocked_until timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('password try from ' || from_address, 0));
  select max(t.tried_at) + interval '15 minutes' into blocked_until
  from (
    select p.tried_at, lag(p.tried_at, 9) over (order by p.tried_at, p.id) as ninth_before
    from password_tries p
    where p.address = from_address and p.tried_at > clock_timestamp() - interval '30 minutes'
  ) t
  where t.tried_at - t.ninth_before < interval '15 minutes';

  if blocked_until > clock_timestamp() then
    blocked_seconds := ceil(extract(epoch from blocked_until - clock_timestamp()));
    return next;
    return;
  end if;

  select d.password_hash, d.version into begin_password_try.password_hash, begin_password_try.version from door d;
  if found then -- without a password there is nothing to try
    insert into password_tries (address) values (from_address) returning id into try_id;
    select count(*) into tries_everywhere from password_tries p where p.tried_at > clock_timestamp() - interval '15 minutes';
  end if;
  return next;
end $$;
