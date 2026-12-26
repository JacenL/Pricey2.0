import { NextResponse, type NextRequest } from "next/server";
import { matchRequest } from "@/match/types";
import { currentSession, fromOurSite, refused, unavailable } from "@/server/auth/door";
import { cookieName, readSession } from "@/server/auth/session";
import { appDb } from "@/server/db";
import { match } from "@/server/match";

const problem = (status: number, error: string) => NextResponse.json({ error }, { status });

/** A tap (S3.1). It checks the door in the same query as the match, because every trip to the database costs time. */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await readSession(request.cookies.get(cookieName)?.value);
    if (!session) return refused();
    const tooBig = Number(request.headers.get("content-length") ?? Infinity) > 20_000;
    const input = tooBig || !fromOurSite(request) ? null : matchRequest.safeParse(await request.json().catch(() => null));
    if (!input?.success) return (await currentSession(request)) ? problem(400, "not a fingerprint from this app") : refused();
    const answer = await match(appDb(), session.version, input.data.fingerprint);
    return answer ? NextResponse.json(answer, { headers: { "Cache-Control": "no-store" } }) : refused();
  } catch (error) {
    return unavailable(error);
  }
}
