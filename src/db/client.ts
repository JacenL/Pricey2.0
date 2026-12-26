import { neon, types } from "@neondatabase/serverless";

/** The one way the app talks to Postgres, so tests can use a small database in memory. */
export type Db = { query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]> };
export type Step = [text: string, params?: unknown[]];
export type WritingDb = Db & { together<Row = Record<string, unknown>>(steps: Step[]): Promise<Row[][]> };   // all or nothing

const wholeNumber = (text: string) => {
  const number = Number(text);
  if (!Number.isSafeInteger(number)) throw new Error("A number in the database is too large to read exactly");
  return number;
};
const bytes = (text: string) => {
  if (!text.startsWith("\\x")) throw new Error("The database gives bytes in a form this app does not read"); // bytea_output must be 'hex', the default
  return Uint8Array.from(Buffer.from(text.slice(2), "hex"));
};
const each = (read: (text: string) => unknown) => function inside(value: unknown): unknown {
  return Array.isArray(value) ? value.map(inside) : value === null ? null : read(value as string);
};
const listOf = (read: (text: string) => unknown) => (text: string) => each(read)(types.getTypeParser(1009)(text));
/** How some values come back, by the number of their type. The tests' database uses these too, so both give the same: an ID or a count is a number, and a day ("2026-12-25") or an exact decimal ("0.50") is text, also in a list. */
export const parsers: Record<number, (text: string) => unknown> = { 20: wholeNumber, 1016: listOf(wholeNumber), 1082: String, 1182: listOf(String), 1700: String, 1231: listOf(String), 17: bytes, 1001: listOf(bytes) };
/** The same parsers as an option for the Neon and pg packages. */
export const reading = { types: { getTypeParser: (id: number, format?: "text" | "binary") => parsers[id] ?? types.getTypeParser(id, format) } };

/** The address holds the password, so it never goes into a message or a log. */
export const withoutAddress = (message: string) => message.replace(/postgres(ql)?:\/\/\S+/gi, "(database address)");

/** Only plain characters, because the package and fetch repeat the whole address when they cannot read it. */
const part = String.raw`(?:[\w.~-]|%[0-9a-f]{2})+`;
const address = new RegExp(String.raw`^postgres(?:ql)?://${part}:${part}@(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*(?::\d{1,5})?/${part}(?:\?(?:[\w.~=&-]|%[0-9a-f]{2})*)?$`, "i");
export function checkAddress(url: string) {
  if (!address.test(url) || /\s/.test(url) || !URL.canParse(url) || !URL.canParse(url.replace(/^\w+:/, "https:"))) throw new Error("The database address is not valid");
}

/** A new error with the cleaned message and Postgres's own code. Every other field of the old one may repeat the address. */
export function cleanError(error: unknown): Error {
  const { message, code } = error as { message?: unknown; code?: unknown };
  const clean = new Error(withoutAddress(typeof message === "string" ? message : "The database did not answer"));
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? Object.assign(clean, { code }) : clean;
}

export function neonDb(url: string): WritingDb {
  checkAddress(url);
  const sql = neon(url);
  return {
    query: async <Row>(text: string, params: unknown[] = []) => {
      try {
        return (await sql.query(text, params, reading)) as Row[]; // the package ignores "types" given to neon() itself
      } catch (error) {
        throw cleanError(error);
      }
    },
    together: async <Row>(steps: Step[]) => {
      if (steps.length === 0) return [];
      try {
        return (await sql.transaction(steps.map(([text, params = []]) => sql.query(text, params, reading)), reading)) as Row[][];
      } catch (error) {
        throw cleanError(error);
      }
    },
  };
}
