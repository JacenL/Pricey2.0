import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { Client, Pool } from "pg";
import { parsers, reading, type Db } from "@/db/client";
import { applyMigrations, readMigrations } from "@/db/migrate";

export const migrations = readMigrations("db/migrations");

/** Reads the address part by part, because an address can hold a second server after a "?" that wins over the first. */
export function localServer(address: string) {
  const url = URL.canParse(address) ? new URL(address) : null;
  const local = url && /^postgres(ql)?:$/.test(url.protocol) && ["localhost", "127.0.0.1"].includes(url.hostname) && !url.search && !url.hash;
  if (!local) throw new Error("Tests only use a database on the same computer");
  return { host: url.hostname, port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
}

/**
 * A new, empty Postgres. On this computer it lives in memory. On GitHub it is a real server with
 * Neon's version (TEST_DATABASE_URL), which can also do several things at the same moment.
 */
export async function emptyDb(): Promise<Db> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) {
    const pg = await PGlite.create({ extensions: { vector }, parsers });
    return { query: async <Row>(text: string, params: unknown[] = []) => (await pg.query<Row>(text, params)).rows };
  }
  const where = localServer(server);
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client({ ...where, database: "postgres" });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const pool = new Pool({ ...where, database: name, max: 20, allowExitOnIdle: true, ...reading });
  return { query: async <Row>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as Row[] };
}

export async function testDb(): Promise<Db> {
  const db = await emptyDb();
  await applyMigrations(db, migrations);
  return db;
}

/** A made-up fingerprint of length 1 that points in one direction. */
export const fingerprint = (direction: number) => `[${Array.from({ length: 512 }, (_, i) => (i === direction ? 1 : 0)).join()}]`;
