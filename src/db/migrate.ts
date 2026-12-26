import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Db } from "./client";

export type Migration = { name: string; sql: string };

const quote = "$migration$";

export function readMigrations(folder: string): Migration[] {
  return readdirSync(folder).sort().map((name) => ({ name, sql: readFileSync(`${folder}/${name}`, "utf8") }));
}

/** Checks the whole history under one lock, then applies missing files in number order. */
export async function applyMigrations(db: Db, migrations: Migration[]): Promise<string[]> {
  const numbers = new Set<string>();
  const ordered = [...migrations].sort((a, b) => a.name.localeCompare(b.name));
  for (const { name, sql } of ordered) {
    if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) throw new Error(`Not a migration name: ${name}`);
    if (sql.includes(quote) || sql.includes("$run$")) throw new Error(`${name} may not contain ${quote} or $run$`);
    const number = name.slice(0, 4);
    if (numbers.has(number)) throw new Error(`Duplicate migration number: ${number}`);
    numbers.add(number);
  }
  const files = ordered.map((migration) => ({ ...migration, sha256: createHash("sha256").update(migration.sql).digest("hex") }));
  const run = randomUUID();
  await db.query(`do $run$ begin
    perform pg_advisory_xact_lock(20261225);
    create table if not exists schema_migrations (name text primary key, sha256 text not null, run uuid not null, applied_at timestamptz not null default clock_timestamp());
  end $run$`);
  // Names and hashes contain no SQL punctuation; migration bodies use a reserved
  // dollar quote. All preflight checks and writes share the lock and transaction,
  // including when another runner is waiting. No pending SQL runs before validation.
  const supplied = files.length ? `values ${files.map(({ name, sha256 }) => `('${name}', '${sha256}')`).join(",")}` : "select null::text, null::text where false";
  await db.query(`do $run$
    declare old record; expected text;
    begin
      perform pg_advisory_xact_lock(20261225);
      for old in select name, sha256 from schema_migrations order by name loop
        select f.sha256 into expected from (${supplied}) as f(name, sha256) where f.name = old.name;
        if expected is null then
          raise exception '% was applied, but its file is gone or was renamed. Nothing was changed.', old.name;
        elsif expected <> old.sha256 then
          raise exception '% was changed after it was applied. Add a new migration instead.', old.name;
        end if;
      end loop;
      ${files.map(({ name }) => `
        if not exists (select from schema_migrations where name = '${name}')
          and '${name.slice(0, 4)}' < (select max(left(name, 4)) from schema_migrations) then
          raise exception '${name} is numbered below an applied migration. Nothing was changed.';
        end if;`).join("\n")}
      ${files.map(({ name, sql, sha256 }) => `
        if not exists (select from schema_migrations where name = '${name}') then
          execute ${quote}${sql}${quote};
          insert into schema_migrations (name, sha256, run) values ('${name}', '${sha256}', '${run}');
        end if;`).join("\n")}
    end $run$`);
  return (await db.query<{ name: string }>("select name from schema_migrations where run = $1 order by name", [run])).map((row) => row.name);
}
