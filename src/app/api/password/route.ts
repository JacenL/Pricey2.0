import type { NextRequest } from "next/server";
import { addressOf } from "@/server/auth/address";
import { fromOurSite, logProblem, tryPassword } from "@/server/auth/door";
import { sessionCookie } from "@/server/auth/session";
import { appDb } from "@/server/db";

export const maxDuration = 30;

const goTo = (path: string, headers: Record<string, string> = {}) => new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store", ...headers } });

export async function POST(request: NextRequest): Promise<Response> {
  if (!fromOurSite(request)) return new Response(null, { status: 403 });
  if (Number(request.headers.get("content-length") ?? Infinity) > 4_000) return new Response(null, { status: 413 });
  const password = (await request.formData().catch(() => null))?.get("password");
  if (typeof password !== "string" || !password || password.length > 200) return goTo("/password?problem=wrong");
  try {
    const answer = await tryPassword(appDb(), addressOf(request.headers), password);
    if (answer.result === "ok") return goTo("/", { "Set-Cookie": await sessionCookie(answer.version) });
    return goTo(answer.result === "blocked" ? `/password?problem=blocked&minutes=${Math.ceil(answer.seconds / 60)}` : "/password?problem=wrong");
  } catch (error) {
    logProblem(error);
    return goTo("/password?problem=down");
  }
}
