import type { MatchAnswer, MatchRequest } from "@/match/types";
import { readAnswer } from "../answer";
import type { Trouble } from "../state";

const PATIENCE = 10_000;

export type Lookup = { answer: MatchAnswer } | { signedOut: true } | { why: Trouble };

/** Asks which item it is. Only the numbers leave the phone, never a picture. */
export async function lookUp(fingerprint: number[]): Promise<Lookup> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch("/api/match", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "models-1", fingerprint } satisfies MatchRequest),
      signal: AbortSignal.timeout(PATIENCE),
    });
    if (response.status === 401) return { signedOut: true };
    if (!response.ok) return { why: "server" };
    body = await response.json();
  } catch (error) {
    // Half an answer is no JSON, and that is the server's fault. Everything else here is the connection.
    return { why: error instanceof SyntaxError ? "server" : "offline" };
  }
  const answer = readAnswer(body);
  return answer ? { answer } : { why: "server" };
}

/** Wakes the database, so that the first tap is fast. False when this phone is signed out. */
export async function wake(): Promise<boolean> {
  try {
    return (await fetch("/api/health", { cache: "no-store" })).status !== 401;
  } catch {
    return true; // No connection. The first tap will say so.
  }
}
