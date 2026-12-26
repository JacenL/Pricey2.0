import { neon } from "@neondatabase/serverless";

/** The one way the app talks to Postgres, so tests can use a small database in memory. */
export type Db = { query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]> };

/** The address holds the password, so it never goes into a message or a log. */
export const withoutAddress = (message: string) => message.replace(/postgres(ql)?:\/\/\S+/gi, "(database address)");

/** Only plain characters, because the package and fetch repeat the whole address when they cannot read it. */
const part = String.raw`(?:[\w.~-]|%[0-9a-f]{2})+`;
const address = new RegExp(String.raw`^postgres(?:ql)?://${part}:${part}@(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*(?::\d{1,5})?/${part}(?:\?(?:[\w.~=&-]|%[0-9a-f]{2})*)?$`, "i");
const isAddress = (url: string) => address.test(url) && !/\s/.test(url) && URL.canParse(url) && URL.canParse(url.replace(/^\w+:/, "https:"));

export function neonDb(url: string): Db {
  if (!isAddress(url)) throw new Error("The database address is not valid");
  const sql = neon(url);
  return {
    query: async <Row>(text: string, params: unknown[] = []) => {
      try {
        return (await sql.query(text, params)) as Row[];
      } catch (error) {
        // A new error with the cleaned message and Postgres's own code. Every other field of the old one may repeat the address.
        const { message, code } = error as { message?: unknown; code?: unknown };
        const clean = new Error(withoutAddress(typeof message === "string" ? message : "The database did not answer"));
        throw typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? Object.assign(clean, { code }) : clean;
      }
    },
  };
}
