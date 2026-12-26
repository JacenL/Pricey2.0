import { NextResponse, type NextRequest } from "next/server";
import type { Db } from "@/db/client";
import { appDb } from "@/server/db";
import { isPassword } from "./password";
import { cookieName, readSession, type Session } from "./session";

export type TryResult = { result: "ok"; version: string } | { result: "wrong" } | { result: "blocked"; seconds: number };

type Reserved = { try_id: string | null; password_hash: string | null; version: string | null; blocked_seconds: number | null; tries_everywhere: number | null; must_wait: boolean };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const retryWaits = [250, 500, 1_000, 2_000];

/** Many wrong tries from many addresses slow every try down, up to 5 seconds. Signed-in phones never come here. */
export const delayFor = (triesEverywhere: number) => Math.min(5_000, Math.max(0, triesEverywhere - 50) * 100);

export async function tryPassword(db: Db, address: string, password: string, wait = sleep): Promise<TryResult> {
  let row: Reserved | undefined;
  for (let attempt = 0; ; attempt++) {
    [row] = await db.query<Reserved>("select try_id::text, password_hash, version, blocked_seconds, tries_everywhere, must_wait from begin_password_try($1)", [address]);
    if (!row) throw new Error("The database did not answer the password try");
    if (!row.must_wait) break;
    const pause = retryWaits[attempt];
    if (pause === undefined) throw new Error("Too many password checks are running right now");
    await wait(pause);
  }
  if (row.blocked_seconds !== null) return { result: "blocked", seconds: row.blocked_seconds };
  if (!row.password_hash || !row.version || !row.try_id) throw new Error("No password has been set");
  let wrong = false;
  let compared = false;
  try {
    await wait(delayFor(row.tries_everywhere ?? 0));
    wrong = !(await isPassword(password, row.password_hash));
    compared = true;
  } finally {
    // Only a password that was compared and wrong counts; the visitor learns nothing unless finish succeeds.
    const [done] = await db.query<{ finished: boolean }>("select finish_password_try($1, $2, $3) as finished", [row.try_id, compared && wrong, row.version]);
    if (!done?.finished) throw new Error("The password try could not be finished");
  }
  return wrong ? { result: "wrong" } : { result: "ok", version: row.version };
}

/** The signed-in phone behind a request, or null. Asks the database, so a changed password works at once. */
export async function currentSession(request: NextRequest, db: () => Db = appDb): Promise<Session | null> {
  const session = await readSession(request.cookies.get(cookieName)?.value);
  if (!session) return null;
  const [row] = await db().query<{ valid: boolean }>("select check_session($1) as valid", [session.version]);
  return row?.valid ? session : null;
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
