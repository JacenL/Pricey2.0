-- Matching a phone's fingerprint with the known looks (S3.1). See "The rule" in docs/decisions/0006-matching.md.

-- A fingerprint of what a look is called, made by the same model, so a photo can be compared with words.
create table name_fingerprints_models_1 (
  look_id bigint primary key references looks on delete cascade,
  words text not null check (words ~ '\S'), -- the description it was made from, to make it again for a new model
  numbers vector(512) not null check (abs(vector_norm(numbers) - 1) < 0.001)
);

-- After a new name the old fingerprint would describe something else. Without one the look is not known until it is made again.
create function public.forget_name_fingerprint() returns trigger language plpgsql as $$
begin
  delete from public.name_fingerprints_models_1 where look_id = new.id;
  return null;
end $$;
create trigger forget_name_fingerprint after update of category, maker, model on looks for each row
  when ((old.category, old.maker, old.model) is distinct from (new.category, new.maker, new.model)) execute function public.forget_name_fingerprint();

-- Every tap reads all fingerprints. Kept inside the row, that takes one step instead of two for each.
alter table fingerprints_models_1 alter column numbers set storage plain;
alter table name_fingerprints_models_1 alter column numbers set storage plain;

-- As before, and the name needs a fingerprint too.
create or replace view known_looks as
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
              where r.look_id = l.id)
  and exists (select from name_fingerprints_models_1 n where n.look_id = l.id);
