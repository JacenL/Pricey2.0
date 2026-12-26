-- The catalogue: looks, versions, prices, look-alikes, reference pictures and fingerprints.
-- The words are explained in SPEC.md, the reasons in docs/decisions/0005-database.md.
create extension if not exists vector;

-- The same name in different spellings gives the same key: "WH-1000XM5", "wh1000 xm5" and "WH - 1000XM5".
-- What tells products apart stays: "S24" and "S24+", "Model O" and "Model O-", "1 2" and "12", "2.5" and "25".
create function public.name_key(name text) returns text
language plpgsql immutable strict parallel safe as $$
declare
  k text := lower(normalize(translate(name, '™®©', ''), NFKD));
begin
  k := regexp_replace(k, '[\u0300-\u036f]', '', 'g'); -- accents
  k := translate(k, U&'_\2010\2011\2012\2013\2014\2212\2019', ' ------'''); -- one kind of hyphen and apostrophe
  k := regexp_replace(k, '-(?=\s*([(),:!]|$))', '~', 'g'); -- a hyphen at the end of a part belongs to the name: "Model O- (2023)"
  k := regexp_replace(k, '[(),:!]|(?<![0-9])\.|\.(?![0-9])', ' ', 'g'); -- dots count only inside a number
  -- Beside a space, a hyphen may belong to the name too: "Model O- Wireless" is not "Model O Wireless". So it is closed
  -- up only before a code ("WH- 1000XM5", but not a small number or a year: "Model O- 2023") and after a digit ("M4- Pro", "5 - Digital").
  k := regexp_replace(k, '(?<=[[:alnum:]])\s*-\s*(?=[[:alnum:]]*[0-9])(?!([0-9]{1,2}|(18|19|20)[0-9]{2})(?![[:alnum:]]))|(?<=[0-9])\s*-\s*', '-', 'g');
  k := regexp_replace(k, '([0-9])[-\s]+(?=[0-9])', '\1_', 'g');
  k := regexp_replace(k, '(?<=[[:alnum:]])[-''](?=[[:alnum:]])', '', 'g');
  return translate(regexp_replace(k, '\s+', '', 'g'), '~', '-');
end $$;

-- Written as JSON, so a value can never be read as another field.
create function public.version_key(details jsonb) returns text
language sql immutable strict parallel safe as $$
  select coalesce(jsonb_object_agg(d.key, public.name_key(d.value))::text, '{}') from jsonb_each_text(details) as d
$$;

-- Email and web addresses never belong in a name (S5.5). A second net: the app refuses more (0005-database.md).
create function public.has_contact(words text) returns boolean
language sql immutable parallel safe as $$ select coalesce(normalize(words, NFKC) ~* '@|://|www\.', false) $$;

-- https only, with a normal host name: no sign-in part, port or bare number address. Plain letters only, as the app writes them.
create function public.is_web_link(url text) returns boolean
language sql immutable parallel safe as $$
  select coalesce(length(url) <= 2000 and url ~ '^[!-~]+$' and strpos(url, '\') = 0 and length(split_part(url, '/', 3)) <= 253
    and url ~* '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9](/\S*)?$', false)
$$;

create function public.are_web_links(urls text[]) returns boolean
language sql immutable parallel safe as $$
  select coalesce(bool_and(public.is_web_link(u.url)), true) from unnest(urls) as u(url)
$$;

-- Inspect every source, not its display name, path, or a substring of another host.
create function public.has_auto_dev(urls text[]) returns boolean
language sql immutable parallel safe as $$
  select coalesce(bool_or(u.url ~* '^https://([a-z0-9-]+\.)*auto\.dev(/|$)'), false) from unnest(urls) as u(url)
$$;

-- Same conservative grouping as siteOf in the app. Different hosts still need a
-- human check for independent ownership; this is not a public-suffix registry.
create function public.source_site(url text) returns text
language sql immutable strict parallel safe as $$
  select substring(lower(split_part(url, '/', 3)) from
    '([^.]+\.(co|com|org|net|gov|edu|ac|or|ne)\.[a-z]{2}|[^.]+\.[^.]+)$')
$$;

create function public.source_site_count(urls text[]) returns integer
language sql immutable parallel safe as $$
  select count(distinct public.source_site(u.url))::integer from unnest(urls) as u(url)
$$;

create table looks (
  id bigint generated always as identity primary key,
  category text not null check (category in
    ('phone', 'laptop', 'tablet', 'keyboard', 'headphones', 'console', 'camera', 'watch', 'sneaker', 'car', 'other')),
  maker text not null check (length(maker) <= 60 and not public.has_contact(maker)),
  model text not null check (length(model) <= 120 and not public.has_contact(model)),
  maker_key text not null generated always as (public.name_key(maker)) stored check (maker_key ~ '[[:alnum:]]'),
  model_key text not null generated always as (public.name_key(model)) stored check (model_key ~ '[[:alnum:]]'),
  created_at timestamptz not null default now(),
  checked_at timestamptz,       -- someone confirmed the name; empty means discovered
  twins_checked_at timestamptz, -- someone looked for near twins; empty means nobody knows
  unique (maker_key, model_key)
);

-- Addition tools call this before saving and show the candidates to the person
-- checking the name. It includes exact matches and never decides to merge rows.
create function public.similar_looks(wanted_maker text, wanted_model text)
returns table (look_id bigint, maker text, model text)
language sql stable strict parallel safe as $$
  select l.id, l.maker, l.model from looks l
  where translate(l.maker_key, '-_', '') = translate(public.name_key(wanted_maker), '-_', '')
    and translate(l.model_key, '-_', '') = translate(public.name_key(wanted_model), '-_', '')
  order by l.id
$$;

create table versions (
  id bigint generated always as identity primary key,
  look_id bigint not null references looks on delete cascade,
  -- For example {"storage": "256 GB"}. Empty means the version is not known.
  details jsonb not null default '{}'
    check (jsonb_typeof(details) = 'object' and not jsonb_path_exists(details, 'strict $.* ? (@.type() != "string")'))
    check (not public.has_contact(details::text)),
  details_key text not null generated always as (public.version_key(details)) stored,
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  unique (look_id, details_key)
);

create table prices (
  id bigint generated always as identity primary key,
  version_id bigint not null references versions on delete cascade,
  condition text not null check (condition in ('new', 'used')),
  low_cents integer not null check (low_cents > 0), -- US dollars
  high_cents integer not null,
  basis text not null check (basis in ('retail', 'listings', 'guides')),
  evidence_count integer not null, -- shops, sellers or price guides behind the price
  source_url text not null check (public.is_web_link(source_url)),
  source_name text not null check (source_name ~ '\S'),
  source_credit text,
  more_source_urls text[] not null default '{}' check (public.are_web_links(more_source_urls)),
  provider text not null default 'web' check (provider in ('web', 'auto.dev')), -- so one provider's prices can go at once
  priced_on date not null check (priced_on between date '2000-01-01' and date '9999-12-31'),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  unique (version_id, condition),
  check (high_cents >= low_cents),
  check (provider = 'auto.dev' or not public.has_auto_dev(array_prepend(source_url, more_source_urls))),
  check ((condition = 'new') = (basis = 'retail')),
  -- "Typical used price" in SPEC.md: five sellers, or two independent guides within 20% of each other, with a link to each.
  check (evidence_count >= case basis when 'retail' then 1 when 'listings' then 5 else 2 end),
  check (basis <> 'guides' or (public.source_site_count(array_prepend(source_url, more_source_urls)) >= 2 and high_cents::bigint * 5 <= low_cents::bigint * 6))
);

-- Two looks people could mix up, stored once. A look cannot be deleted while it is here:
-- the other one would seem to have no twin and get instant answers it should not.
create table look_twins (
  look_id bigint not null references looks on delete restrict,
  twin_id bigint not null references looks on delete restrict,
  primary key (look_id, twin_id),
  check (look_id < twin_id)
);
create index on look_twins (twin_id);

-- Near twins we have no entry for.
create table outside_twins (
  look_id bigint not null references looks on delete cascade,
  name text not null check (length(name) <= 180 and not public.has_contact(name)),
  name_key text not null generated always as (public.name_key(name)) stored check (name_key ~ '[[:alnum:]]'),
  source_url text not null check (public.is_web_link(source_url)),
  primary key (look_id, name_key)
);

-- Links only. The pictures themselves are never stored.
create table reference_pictures (
  id bigint generated always as identity primary key,
  look_id bigint not null references looks on delete cascade,
  url text not null check (public.is_web_link(url)),
  credit text,
  sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'), -- one picture cannot stand for two looks
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  created_at timestamptz not null default now()
);
create index on reference_pictures (look_id);

-- One table for each model release, so fingerprints of different models are never compared (S5.6).
create table fingerprints_models_1 (
  picture_id bigint primary key references reference_pictures on delete cascade,
  numbers vector(512) not null check (abs(vector_norm(numbers) - 1) < 0.001)
);

-- What someone checked is what is stored: changing it takes the check away, unless the same change brings a new one.
create function public.uncheck() returns trigger language plpgsql as $$
declare
  checks constant text[] := '{checked_at,twins_checked_at,maker_key,model_key,details_key}'; -- the keys follow from the rest
begin
  if to_jsonb(new) - checks is distinct from to_jsonb(old) - checks then
    if new.checked_at is not distinct from old.checked_at then
      new.checked_at := null;
    end if;
    if tg_table_name = 'looks' then
      if new.twins_checked_at is not distinct from old.twins_checked_at then
        new.twins_checked_at := null;
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger uncheck before update on looks for each row execute function public.uncheck();
create trigger uncheck before update on versions for each row execute function public.uncheck();
create trigger uncheck before update on prices for each row execute function public.uncheck();

-- Some things cannot be changed at all, because what hangs on them would then belong to something else.
create function public.refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '%', tg_argv[0];
end $$;
create trigger fixed before update on looks for each row when (old.category <> new.category)
  execute function public.refuse_change('A look cannot move to another category. Delete it and add a new one.');
create trigger fixed before update on versions for each row when (old.look_id <> new.look_id)
  execute function public.refuse_change('A version cannot move to another look. Delete it and add a new one.');
create trigger fixed before update on prices for each row when (old.version_id <> new.version_id)
  execute function public.refuse_change('A price cannot move to another version. Delete it and add a new one.');
create trigger fixed before update on reference_pictures for each row when (old.sha256 <> new.sha256 or old.look_id <> new.look_id)
  execute function public.refuse_change('A reference picture cannot be replaced. Delete it and add the new one.');
create trigger fixed before update on fingerprints_models_1 for each row when (old.picture_id <> new.picture_id)
  execute function public.refuse_change('A fingerprint cannot move to another picture. Delete it and add a new one.');

-- "Known" and the twin state are always worked out, never set by hand.
create view known_looks as
select l.id as look_id, l.category, l.maker, l.model,
  case
    when exists (select from look_twins t where l.id in (t.look_id, t.twin_id))
      or exists (select from outside_twins o where o.look_id = l.id) then 'present'
    when l.twins_checked_at is not null then 'none'
    else 'unknown'
  end as twins
from looks l
where l.checked_at is not null
  and exists (select from versions v join prices p on p.version_id = v.id
              where v.look_id = l.id and v.checked_at is not null and p.checked_at is not null)
  and exists (select from reference_pictures r join fingerprints_models_1 f on f.picture_id = r.id
              where r.look_id = l.id);
