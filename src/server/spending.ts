import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Db } from "@/db/client";

/** Throw this from a call when it certainly cost nothing, such as a refused connection. Anything else counts in full. */
export class NotCharged extends Error {}

type Call<T> = {
  /** The signed-in phone, and the random ID it made for this tap. The same tap always sends the same ID. */
  session: string;
  request: string;
  service: "closer look" | "price search";
  model: string;
  /** The most this call can cost, in millionths of a dollar. One token at $4 a million costs 4. */
  most: number;
  /** After this long the call is stopped. */
  seconds: number;
  run: (signal: AbortSignal) => Promise<{ answer: T; cost: number }>;
};

export type Paid<T> = { state: "finished"; answer: T } | { state: "busy" | "paused" | "phone limit" | "failed" };

const digest = (use: string, { session, request, service }: Pick<Call<unknown>, "session" | "request" | "service">) => createHash("sha256").update(JSON.stringify([use, session, request, service])).digest();

// The database keeps neither the request ID nor the key, so nobody can read a saved answer there (S5.5).
function lock(key: Buffer, answer: unknown): string {
  const start = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, start);
  const body = Buffer.concat([cipher.update(JSON.stringify(answer)), cipher.final()]);
  return Buffer.concat([start, cipher.getAuthTag(), body]).toString("base64");
}
function unlock(key: Buffer, saved: string): unknown {
  const bytes = Buffer.from(saved, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 }).setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}

/** The only way to make a paid call (S6.3). It never tries again by itself: only a person can ask again (S3.8). */
export async function paidCall<T>(db: Db, call: Call<T>): Promise<Paid<T>> {
  if (!Number.isSafeInteger(call.most) || call.most <= 0) throw new Error("A paid call needs a highest cost");
  const key = digest("answer", call);
  const [begun] = await db.query<{ state: "go" | "finished" | "busy" | "paused" | "phone limit"; call_id: string; answer: string | null }>(
    "select state, call_id::text, encode(answer, 'base64') as answer from begin_paid_call($1, $2, $3, $4, $5, $6)",
    [digest("request", call).toString("hex"), call.session, call.service, call.model, call.most, Math.ceil(call.seconds) + 10],
  );
  if (!begun) throw new Error("The database did not answer the paid call");
  if (begun.state === "finished") return { state: "finished", answer: unlock(key, begun.answer!) as T };
  if (begun.state !== "go") return { state: begun.state };

  // If this fails, the reservation stays counted. That is the safe side, so the person still gets the answer.
  const finish = (cost: number | null, answer: string | null) =>
    db.query("select finish_paid_call($1, $2, decode($3, 'base64'))", [begun.call_id, cost, answer]).catch(() => console.error(`Paid call ${begun.call_id} could not be settled`));
  let result: { answer: T; cost: number };
  try {
    const signal = AbortSignal.timeout(call.seconds * 1_000);
    const stopped = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("too slow")), { once: true }));
    result = await Promise.race([call.run(signal), stopped]);
  } catch (error) {
    await finish(error instanceof NotCharged ? 0 : null, null);
    return { state: "failed" };
  }
  const known = Number.isFinite(result.cost) && result.cost >= 0;
  if (!known || result.cost > call.most) console.error(`Paid call ${begun.call_id} cost ${known ? "more than its reservation" : "an unknown amount"}`);
  let saved: string | null = null;
  try {
    saved = lock(key, result.answer);
  } catch {
    console.error(`The answer of paid call ${begun.call_id} could not be saved`); // it is paid for, so the person still gets it
  }
  await finish(known ? Math.ceil(result.cost) : null, saved);
  return { state: "finished", answer: result.answer };
}
