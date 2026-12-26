import { storedFingerprint } from "@/catalogue/fingerprint";
import type { Db } from "@/db/client";
import { decide, leastChoice, type Candidate } from "@/match/rule";
import type { MatchAnswer } from "@/match/types";

// One trip to the database: is the phone signed in, which looks are nearest, and what do they cost?
// The two best by score and the two best by photo say whether one is clearly ahead. The choices are the best three whose photos are alike enough, and those can stand further back.
const nearest = `
with door_open as materialized (select check_session($1::uuid) as yes),
photos as (
  select r.look_id, max(-(f.numbers <#> $2::vector)) as photo
  from fingerprints_models_1 f join reference_pictures r on r.id = f.picture_id
  where (select yes from door_open)
  group by r.look_id
),
ranked as materialized (
  select k.*, p.photo, p.photo - (n.numbers <#> $2::vector) as score
  from photos p join known_looks k using (look_id) join name_fingerprints_models_1 n using (look_id)
),
best as (
  (select * from ranked order by score desc, look_id limit 2)
  union (select * from ranked order by photo desc, look_id limit 2)
  union (select * from ranked where photo >= $3 order by score desc, look_id limit 3)
)
select (select yes from door_open) as signed_in, coalesce((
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
  const [row] = await db.query<{ signed_in: boolean; candidates: Candidate[] }>(nearest, [sessionVersion, storedFingerprint(fingerprint), leastChoice]);
  return row?.signed_in ? decide(row.candidates) : null;
}
