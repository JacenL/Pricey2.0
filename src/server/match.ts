import type { Db } from "@/db/client";
import { decide, type Candidate } from "@/match/rule";
import type { MatchAnswer } from "@/match/types";

// One trip to the database: is the phone signed in, which looks are nearest, and what do they cost?
const nearest = `
with door_open as (select 1 from door where version = $1::uuid),
photos as (
  select r.look_id, max(-(f.numbers <#> $2::vector)) as photo
  from fingerprints_models_1 f join reference_pictures r on r.id = f.picture_id
  where exists (select from door_open)
  group by r.look_id
),
best as (
  select k.*, p.photo, p.photo - (n.numbers <#> $2::vector) as score
  from photos p join known_looks k using (look_id) join name_fingerprints_models_1 n using (look_id)
  order by score desc, k.look_id
  limit 3
)
select exists (select from door_open) as signed_in, coalesce((
  select jsonb_agg(jsonb_build_object('twins', b.twins, 'photo', b.photo, 'score', b.score, 'item', jsonb_build_object(
    'id', b.look_id::text, 'category', b.category, 'maker', b.maker, 'model', b.model, 'versions', (
      select jsonb_agg(jsonb_build_object('id', v.id::text, 'details', v.details, 'prices', coalesce((
        select jsonb_agg(jsonb_build_object('condition', p.condition, 'lowCents', p.low_cents, 'highCents', p.high_cents, 'basis', p.basis, 'pricedOn', p.priced_on,
          'sourceUrl', p.source_url, 'sourceName', p.source_name, 'sourceCredit', p.source_credit) order by p.condition)
        from prices p where p.version_id = v.id and p.checked_at is not null), '[]')) order by v.id)
      from versions v where v.look_id = b.look_id and v.checked_at is not null))) order by b.score desc, b.look_id)
  from best b), '[]') as candidates`;

/** Null when the password changed since this phone signed in. */
export async function match(db: Db, sessionVersion: string, fingerprint: number[]): Promise<MatchAnswer | null> {
  const length = Math.hypot(...fingerprint);
  const [row] = await db.query<{ signed_in: boolean; candidates: Candidate[] }>(nearest, [sessionVersion, `[${fingerprint.map((n) => n / length).join()}]`]);
  return row?.signed_in ? decide(row.candidates) : null;
}
