import { neon } from "@neondatabase/serverless";

/** The one way the app talks to Postgres, so tests can use a small database in memory. */
export type Db = { query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]> };

/** The address holds the password, so it never goes into a message or a log. */
export const withoutAddress = (message: string) => message.replace(/postgres(ql)?:\/\/\S+/gi, "(database address)");

/** Only plain characters, because the package and fetch repeat the whole address when they cannot read it. */
const part = String.raw`(?:[\w.~-]|%[0-9a-f]{2})+`;
const address = new RegExp(String.raw`^postgres(?:ql)?://${part}:${part}@(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*(?::\d{1,5})?/${part}(?:\?(?:[=&]|${part})*)?$`, "i");
const isAddress = (url: string) => address.test(url) && !/\s/.test(url) && URL.canParse(url) && URL.canParse(url.replace(/^\w+:/, "https:"));

export function neonDb(url: string): Db {
  if (!isAddress(url)) throw new Error("The database address is not valid");
  const sql = neon(url);
  return {
    query: async <Row>(text: string, params: unknown[] = []) => {
      try {
        return (await sql.query(text, params)) as Row[];
      } catch (error) {
        const message = String(error);
        // A second net. Other errors go on as they are, because their code says what went wrong.
        throw message === withoutAddress(message) ? error : new Error(withoutAddress(message));
      }
    },
  };
}
