import { storedFingerprint } from "@/catalogue/fingerprint";
import type { LookInput } from "@/catalogue/types";
import type { Db } from "@/db/client";
import { leastChoice } from "@/match/rule";
import type { Item } from "@/match/types";

export type Offer = {
  id: string;
  maker: string;
  model: string;
  pictures: { url: string; width: number; height: number }[];
};

// Same score as match.ts. A choice can be further back than the five offers.
export async function nearest(db: Db, fingerprint: number[]) {
  const [row] = await db.query<{ offers: Offer[]; choices: string[] }>(`
    with photos as (
      select r.look_id, max(-(f.numbers <#> $1::vector)) as photo
      from fingerprints_models_1 f join reference_pictures r on r.id = f.picture_id
      group by r.look_id
    ), ranked as materialized (
      select k.look_id, k.maker, k.model, p.photo, p.photo - (n.numbers <#> $1::vector) as score
      from photos p join known_looks k using (look_id) join name_fingerprints_models_1 n using (look_id)
    ), best as (
      select * from ranked order by score desc, look_id limit 5
    )
    select coalesce((select jsonb_agg(jsonb_build_object(
      'id', b.look_id::text, 'maker', b.maker, 'model', b.model,
      'pictures', array(select jsonb_build_object('url', url, 'width', width, 'height', height)
        from reference_pictures where look_id = b.look_id
        and url !~* '^https://upload[.]wikimedia[.]org(/|$)' and greatest(width,height) <= 1200
        order by greatest(width,height) < 300,
          case when greatest(width,height) < 300 then -greatest(width,height) else greatest(width,height) end, id limit 2)
    ) order by b.score desc, b.look_id) from best b), '[]') as offers,
    array(select look_id::text from ranked where photo >= $2 order by score desc, look_id limit 3) as choices
  `, [storedFingerprint(fingerprint), leastChoice]);
  return row!;
}

// Only validated fields are compared, in a read-only query using the catalogue's identity rule.
export async function knownId(db: Db, name: LookInput) {
  const [row] = await db.query<{ id: string }>(`
    select l.id::text from looks l join known_looks k on k.look_id = l.id
    where l.maker_key = name_key($1) and l.model_key = name_key($2)
  `, [name.maker, name.model]);
  return row?.id;
}

export async function items(db: Db, ids: string[]): Promise<Item[]> {
  if (!ids.length) return [];
  return db.query<Item>(`
    select k.look_id::text as id, k.category, k.maker, k.model, (
      select jsonb_agg(jsonb_build_object('id', v.id::text, 'details', v.details, 'prices', coalesce((
        select jsonb_agg(jsonb_build_object('condition', p.condition, 'lowCents', p.low_cents, 'highCents', p.high_cents,
          'basis', p.basis, 'pricedOn', p.priced_on, 'sourceUrl', p.source_url, 'sourceName', p.source_name,
          'sourceCredit', p.source_credit) order by p.condition)
        from prices p where p.version_id = v.id and p.checked_at is not null), '[]')) order by v.id)
      from versions v where v.look_id = k.look_id and v.checked_at is not null
    ) as versions
    from known_looks k join unnest($1::bigint[]) with ordinality wanted(id, pos) on wanted.id = k.look_id
    order by wanted.pos
  `, [ids]);
}
