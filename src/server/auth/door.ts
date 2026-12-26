import { NextResponse, type NextRequest } from "next/server";
import type { Db } from "@/db/client";
import { appDb } from "@/server/db";
import { isPassword } from "./password";
import { cookieName, readSession, type Session } from "./session";

export type TryResult = { result: "ok"; version: string } | { result: "wrong" } | { result: "blocked"; seconds: number };

type Reserved = { try_id: string | null; password_hash: string | null; version: string | null; blocked_seconds: number | null; tries_everywhere: number | null };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Many wrong tries from many addresses slow every try down, up to 5 seconds. Signed-in phones never come here. */
export const delayFor = (triesEverywhere: number) => Math.min(5_000, Math.max(0, triesEverywhere - 50) * 100);

export async function tryPassword(db: Db, address: string, password: string, wait = sleep): Promise<TryResult> {
  const [row] = await db.query<Reserved>("select try_id::text, password_hash, version, blocked_seconds, tries_everywhere from begin_password_try($1)", [address]);
  if (!row) throw new Error("The database did not answer the password try");
  if (row.blocked_seconds !== null) return { result: "blocked", seconds: row.blocked_seconds };
  if (!row.password_hash || !row.version) throw new Error("No password has been set");
  await wait(delayFor(row.tries_everywhere ?? 0));
  let wrong = false;
  try {
    wrong = !(await isPassword(password, row.password_hash));
  } finally {
    // Only a wrong password counts, not one we could not compare.
    if (!wrong) await db.query("delete from password_tries where id = $1", [row.try_id]);
  }
  return wrong ? { result: "wrong" } : { result: "ok", version: row.version };
}

/** The signed-in phone behind a request, or null. Asks the database, so a changed password works at once. */
export async function currentSession(request: NextRequest, db: () => Db = appDb): Promise<Session | null> {
  const session = await readSession(request.cookies.get(cookieName)?.value);
  if (!session) return null;
  const rows = await db().query("select 1 from door where version = $1", [session.version]);
  return rows.length === 1 ? session : null;
}

export const refused = () => NextResponse.json({ error: "signed out" }, { status: 401 });
/** The reason goes to the server's log only. Errors from the database never hold its address (see neonDb). */
export const logProblem = (error: unknown) => console.error("The door stays shut:", error instanceof Error ? error.message : "unknown error");
export const unavailable = (error: unknown) => {
  logProblem(error);
  return NextResponse.json({ error: "unavailable" }, { status: 503 });
};

/** Every server route goes through this, or checks the version in its own query. A test calls each one without a session. */
export function withDoor(handler: (request: NextRequest, session: Session) => Response | Promise<Response>) {
  return async (request: NextRequest): Promise<Response> => {
    let session: Session | null;
    try {
      session = await currentSession(request);
    } catch (error) {
      return unavailable(error);
    }
    return session ? handler(request, session) : refused();
  };
}

/** Other sites can make a browser send a form here, but not with our own address as its origin. "http" and "https" are two sites. */
export function fromOurSite(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  const { protocol, host } = new URL(origin);
  return protocol === request.nextUrl.protocol && host === request.headers.get("host");
}
