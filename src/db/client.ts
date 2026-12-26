import { neon } from "@neondatabase/serverless";

/** The one way the app talks to Postgres, so tests can use a small database in memory. */
export type Db = { query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]> };

/** The address holds the password, so it never goes into a message or a log. */
export const withoutAddress = (message: string) => message.replace(/postgres(ql)?:\/\/\S+/gi, "(database address)");

/** Checked here, because the package's own error repeats the whole address. */
function isAddress(url: string): boolean {
  // Also read it as a web address, as the package does. That refuses more, such as a host that ends in a number.
  const parts = !/\s/.test(url) && URL.canParse(url) && URL.canParse(url.replace(/^\w+:/, "https:")) ? new URL(url) : null;
  return !!parts && /^postgres(ql)?:$/.test(parts.protocol) && !!parts.username && !!parts.password && !!parts.hostname && parts.pathname.length > 1;
}

export function neonDb(url: string): Db {
  if (!isAddress(url)) throw new Error("The database address is not valid");
  const sql = neon(url);
  return { query: async <Row>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as Row[] };
}
