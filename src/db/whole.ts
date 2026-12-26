import { Pool } from "@neondatabase/serverless";
import { checkAddress, cleanError, reading, type Db } from "./client.ts";

// Only for scripts that save a whole file. The website never loads this, so it needs no WebSocket.

/** Runs everything in one transaction. What `work` returns decides: keep it all, or undo it all. An error undoes it all. */
export type Whole = <Result>(work: (db: Db) => Promise<{ keep: boolean; result: Result }>) => Promise<Result>;

/** One connection of the Neon package, or of pg in the tests on GitHub. */
export type Connection = { query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; command: string }> };

/** After `work` said to keep it all, an error means that nobody knows whether it was kept: the answer may have been lost. */
export async function runWhole<Result>(connection: Connection, work: (db: Db) => Promise<{ keep: boolean; result: Result }>): Promise<Result> {
  const ask = async (text: string, params?: unknown[]) => {
    try {
      return await connection.query(text, params);
    } catch (error) {
      throw cleanError(error);
    }
  };
  // Without an answer the connection is closed next, and that undoes everything too.
  const undo = () => ask("rollback").catch(() => {});
  await ask("begin");
  let done;
  try {
    done = await work({ query: async <Row>(text: string, params: unknown[] = []) => (await ask(text, params)).rows as Row[] });
  } catch (error) {
    await undo();
    throw error;
  }
  if (!done.keep) await undo();
  // Postgres answers "commit" with ROLLBACK, and without an error, when an earlier question had failed.
  else if ((await ask("commit")).command !== "COMMIT") throw new Error("The database undid everything at the end");
  return done.result;
}

export function neonWhole(url: string): Whole {
  checkAddress(url);
  return async (work) => {
    const pool = new Pool({ connectionString: url, max: 1, ...reading }); // through globalThis.WebSocket
    // A connection that breaks between two questions says so here too, and unheard that would end the program. The next question fails.
    const heard = () => {};
    pool.on("error", heard);
    try {
      const client = await pool.connect().catch((error: unknown) => { throw cleanError(error); });
      client.on("error", heard);
      try {
        return await runWhole(client, work);
      } finally {
        client.release(true); // closes it
      }
    } finally {
      await pool.end().catch(heard);
    }
  };
}
