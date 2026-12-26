import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { parsers, type Db } from "@/db/client";
import { applyMigrations, readMigrations } from "@/db/migrate";

export const migrations = readMigrations("db/migrations");

/** A real Postgres in memory. Nothing leaves the computer. */
export async function emptyDb(): Promise<Db> {
  const pg = await PGlite.create({ extensions: { vector }, parsers });
  return { query: async <Row>(text: string, params: unknown[] = []) => (await pg.query<Row>(text, params)).rows };
}

export async function testDb(): Promise<Db> {
  const db = await emptyDb();
  await applyMigrations(db, migrations);
  return db;
}

/** A made-up fingerprint of length 1 that points in one direction. */
export const fingerprint = (direction: number) => `[${Array.from({ length: 512 }, (_, i) => (i === direction ? 1 : 0)).join()}]`;
