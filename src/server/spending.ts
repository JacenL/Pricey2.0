import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db } from "@/db/client";

/** Throw this from a call when it certainly cost nothing, such as a refused connection. Anything else counts in full. */
export class NotCharged extends Error {}

/** What can be saved and read back unchanged. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };

type Call<T extends Json> = {
  /** The signed-in phone, and the random ID it made for this tap. The same tap always sends the same ID. */
  session: string;
  request: string;
  service: "closer look" | "price search";
  model: string;
  /** The most this call can cost, in millionths of a dollar. One token at $4 a million costs 4. */
  most: number;
  /** After this long the call is stopped. At most 300. */
  seconds: number;
  run: (signal: AbortSignal) => Promise<{ answer: T; cost: number }>;
  /** Keeps the server going until this is done, also after the person has their answer: `after` from next/server. */
  later: (work: Promise<unknown>) => void;
};

/** How long a stopped call may still take to answer or fail, and how long one try to write down the end may take, in milliseconds. */
const GRACE = 2_000;
const WRITE = 1_500;
/** Before each try to write down the end, in milliseconds. */
const PAUSES: readonly number[] = [0, 100, 400];
/** A call may start this late after its reservation was asked for, in milliseconds. */
const LATEST = 5_000;
/**
 * The database holds a request this much longer than its call may take, in seconds: until the call can have started late,
 * answered late and been written down with the last try. Before that nobody may hear "lost", or they would pay twice.
 */
export const HELD = Math.ceil((LATEST + GRACE + PAUSES.reduce((sum, pause) => sum + pause + WRITE, 0)) / 1_000) + 3;

export type Paid<T> = { state: "finished"; answer: T } | { state: "busy" | "paused" | "phone limit" | "failed" | "lost" };
// "failed": asking again with the same request ID makes a new call, but only once this one has really ended. "lost": nobody knows how it ended, so it is never made again.
// Only a new tap, with a new ID, starts another one.

const digest = (use: string, { session, request, service }: Pick<Call<Json>, "session" | "request" | "service">) => createHash("sha256").update(JSON.stringify([use, session, request, service])).digest();

// The database keeps neither the request ID nor the key, so nobody can read a saved answer there (S5.5).
function lock(key: Buffer, answer: string): string {
  const start = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, start);
  const body = Buffer.concat([cipher.update(answer), cipher.final()]);
  return Buffer.concat([start, cipher.getAuthTag(), body]).toString("base64");
}
function unlock(key: Buffer, saved: string): unknown {
  const bytes = Buffer.from(saved, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 }).setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}

/** The only way to make a paid call (S6.3). It never tries again by itself: only a person can ask again (S3.8). */
export async function paidCall<T extends Json>(db: Db, call: Call<T>): Promise<Paid<T>> {
  const { session, request, service, model, most, seconds, run, later } = call;
  if (!Number.isSafeInteger(most) || most <= 0) throw new Error("A paid call needs a highest cost");
  if (!(seconds > 0 && seconds <= 300)) throw new Error("A paid call needs a time limit");
  const requestParts = { session, request, service };
  const key = digest("answer", requestParts);
  // Two clocks: one never goes back, the other also counts the time a stopped server slept.
  const asked = [performance.now(), Date.now()] as const;
  const waited = () => Math.max(performance.now() - asked[0], Date.now() - asked[1]);
  type Begun = { state: "go" | "finished" | "busy" | "lost" | "paused" | "phone limit"; call_id: string; answer: string | null };
  const requestKey = digest("request", requestParts).toString("hex");
  const tryId = randomUUID();
  const begin = db.query<Begun>(
    "select state, call_id::text, encode(answer, 'base64') as answer from begin_paid_call($1, $2, $3, $4, $5, $6, $7)",
    [requestKey, session, service, model, most, Math.ceil(seconds) + HELD, tryId],
  );
  let answered: Begun[] | undefined;
  try {
    answered = await within(begin, LATEST);
  } catch (error) {
    await undo(db, later, requestKey, tryId);
    throw error;
  }
  if (!answered) {
    begin.catch(() => {});
    await undo(db, later, requestKey, tryId);
    return { state: "failed" };
  }
  const [begun] = answered;
  if (!begun) {
    await undo(db, later, requestKey, tryId);
    throw new Error("The database did not answer the paid call");
  }
  if (begun.state === "finished") return { state: "finished", answer: unlock(key, begun.answer!) as T };
  if (begun.state !== "go") return { state: begun.state };

  const id = begun.call_id;
  if (waited() > LATEST) {
    await undo(db, later, requestKey, tryId);
    return { state: "failed" };
  }
  const failed = async (error: unknown): Promise<Paid<T>> => {
    let notCharged = false;
    try { notCharged = error instanceof NotCharged; } catch { /* a hostile thrown value counts in full */ }
    await finish(db, id, notCharged ? 0 : null, true, null);
    return { state: "failed" };
  };
  const finished = async (result: unknown): Promise<Paid<T>> => {
    const hasFields = (typeof result === "object" && result !== null) || typeof result === "function";
    // Read each field once, apart from the other, and never touch `result` again.
    let rawCost: unknown;
    let costRead = false;
    if (hasFields) {
      try {
        rawCost = (result as { cost: unknown }).cost;
        costRead = true;
      } catch { /* unreadable cost counts in full */ }
    }
    // The answer comes from outside, so the type proves nothing: null would round to zero, and the call would count as free.
    const rounded = costRead && typeof rawCost === "number" && rawCost >= 0 ? Math.ceil(rawCost) : NaN;
    const known = Number.isSafeInteger(rounded);
    if (!known || rounded > most) console.error(`Paid call ${id} cost ${known ? "more than its reservation" : "an unknown amount"}`);

    let saved: string | null = null;
    let outcome: Paid<T> = { state: "lost" };
    if (hasFields) {
      try {
        const rawAnswer = (result as { answer: unknown }).answer;
        const text = JSON.stringify(rawAnswer);
        if (text === undefined) throw new Error("not JSON");
        saved = lock(key, text);
        outcome = { state: "finished", answer: JSON.parse(text) as T }; // so the first answer is exactly what asking again gives
      } catch {
        saved = null;
        outcome = { state: "lost" };
        console.error(`The answer of paid call ${id} could not be saved`);
      }
    } else {
      console.error(`The answer of paid call ${id} could not be saved`);
    }
    await finish(db, id, known ? rounded || 0 : null, false, saved);
    return outcome;
  };

  // Stopping a call does not prove that it ended. Until it does, it may still have been paid for, so nothing is written
  // down: the same request is "busy", then "lost". A late answer or error is written down when it comes.
  const limit = Math.ceil(seconds * 1_000);
  const signal = AbortSignal.timeout(limit);
  let started: Promise<unknown>;
  try {
    started = Promise.resolve(run(signal));
  } catch (error: unknown) {
    started = Promise.reject(error);
  }
  const outcome = started.then((result) => () => finished(result), (error: unknown) => () => failed(error));
  const writeDown = await within(outcome, limit + GRACE);
  if (writeDown) return writeDown();
  later(outcome.then((late) => late()));
  return { state: "failed" };
}

/** What `work` gives, or undefined when it takes longer. The work itself goes on. */
async function within<T>(work: Promise<T>, milliseconds: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(resolve, milliseconds, undefined); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Writes down how a call ended, with up to three tries. A second time changes nothing. If none works, the reservation
 * stays counted and the request counts as lost. That is the safe side, so the person still gets the answer.
 */
async function finish(db: Db, id: string, cost: number | null, failed: boolean, answer: string | null) {
  for (const pause of PAUSES) {
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
    const written = db.query("select finish_paid_call($1, $2, $3, decode($4, 'base64'))", [id, cost, failed, answer]).then(() => true, () => false);
    if (await within(written, WRITE)) return;
  }
  console.error(`Paid call ${id} could not be settled`);
}

/**
 * Undoes a reservation whose reply failed, timed out or came too late. The first try is waited for. If it fails, two more
 * follow after 1 and 5 seconds, when the person already knows. Should begin_paid_call still commit later, its mark stops it.
 */
async function undo(db: Db, later: Call<Json>["later"], requestKey: string, tryId: string) {
  const once = async () => await within(db.query("select undo_paid_call($1, $2)", [requestKey, tryId]).then(() => true, () => false), WRITE);
  if (await once()) return;
  later((async () => {
    for (const pause of [1_000, 5_000]) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      if (await once()) return;
    }
    console.error(`Paid call undo for try ${tryId} could not be saved`);
  })());
}
