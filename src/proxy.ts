import { NextResponse, type NextRequest } from "next/server";
import { currentSession, refused, unavailable } from "@/server/auth/door";
import { cookieName, readSession } from "@/server/auth/session";

/** The door (S6.1): without the password there is only the password page. Anything new is closed unless listed here. */
const open = new Set(["/password", "/api/password"]);

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (open.has(pathname)) return NextResponse.next();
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
