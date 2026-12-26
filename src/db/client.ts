import { neon } from "@neondatabase/serverless";

/** The one way the app talks to Postgres, so tests can use a small database in memory. */
export type Db = { query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]> };

export function neonDb(url: string): Db {
  const sql = neon(url);
  return { query: async <Row>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as Row[] };
}
