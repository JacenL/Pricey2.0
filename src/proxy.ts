import { NextResponse, type NextRequest } from "next/server";
import { currentSession, logProblem, refused, unavailable } from "@/server/auth/door";
import { cookieName, readSession } from "@/server/auth/session";

/** The door (S6.1): without the password there is only the password page. Anything new is closed unless listed here. */
const open = new Set(["/password", "/api/password"]);
const previewOpen = (pathname: string) => process.env.VERCEL_ENV === "preview" && (pathname === "/phone-check" || pathname.startsWith("/models/") || pathname.startsWith("/runtime/"));

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  // This also clears old tries. The page opens whatever the answer is.
  if (pathname === "/password") await currentSession(request).catch(logProblem);
  if (open.has(pathname) || previewOpen(pathname)) return NextResponse.next();
  try {
    if (pathname.startsWith("/api/")) {
      // Each route asks the database itself, so a tap needs only one trip there.
      return (await readSession(request.cookies.get(cookieName)?.value)) ? NextResponse.next() : refused();
    }
    return (await currentSession(request)) ? NextResponse.next() : NextResponse.redirect(new URL("/password", request.url));
  } catch (error) {
    return unavailable(error);
  }
}

// The compiled page code is the only thing left out. It is public in the repo anyway.
export const config = { matcher: ["/((?!_next/static/).*)"] };
