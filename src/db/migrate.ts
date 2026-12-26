import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Db } from "./client";

export type Migration = { name: string; sql: string };

const quote = "$migration$";

export function readMigrations(folder: string): Migration[] {
  return readdirSync(folder).sort().map((name) => ({ name, sql: readFileSync(`${folder}/${name}`, "utf8") }));
}

/** Applies what is missing, in order, and returns the names it applied. */
export async function applyMigrations(db: Db, migrations: Migration[]): Promise<string[]> {
  for (const { name, sql } of migrations) {
    if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) throw new Error(`Not a migration name: ${name}`);
    if (sql.includes(quote) || sql.includes("$run$")) throw new Error(`${name} may not contain ${quote} or $run$`);
  }
  await db.query("create table if not exists schema_migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default clock_timestamp())");
  const names = async () => (await db.query<{ name: string }>("select name from schema_migrations")).map((row) => row.name);
  const before = new Set(await names());
  const lost = [...before].find((name) => !migrations.some((migration) => migration.name === name));
  if (lost) throw new Error(`${lost} was applied, but its file is gone or was renamed. Nothing was changed.`);
  for (const { name, sql } of migrations) {
    const sha256 = createHash("sha256").update(sql).digest("hex");
    // One statement, so a migration and its record are saved together or not at all.
    await db.query(`do $run$
      declare applied text;
      begin
        perform pg_advisory_xact_lock(20261225);
        select sha256 into applied from schema_migrations where name = '${name}';
        if applied is null then
          execute ${quote}${sql}${quote};
          insert into schema_migrations (name, sha256) values ('${name}', '${sha256}');
        elsif applied <> '${sha256}' then
          raise exception '${name} was changed after it was applied. Add a new migration instead.';
        end if;
      end $run$`);
  }
  return (await names()).filter((name) => !before.has(name)).sort();
}
