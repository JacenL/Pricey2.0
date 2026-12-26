import { randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";

/** A session is one signed-in phone. `version` is the door's version when it signed in. */
export type Session = { id: string; version: string };

const days = 180;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const secure = process.env.NODE_ENV === "production";
// Browsers accept a __Host- cookie only over https, from this exact site.
export const cookieName = secure ? "__Host-pricey" : "pricey";

function key(): Uint8Array {
  const value = process.env.SESSION_KEY ?? "";
  if (value.length < 43) throw new Error("SESSION_KEY is missing or shorter than 32 random bytes");
  return new TextEncoder().encode(value);
}

export async function sessionCookie(version: string): Promise<string> {
  const token = await new SignJWT({ version }).setProtectedHeader({ alg: "HS256" }).setJti(randomUUID()).setIssuedAt().setExpirationTime(`${days} days`).sign(key());
  return `${cookieName}=${token}; Path=/; Max-Age=${days * 86_400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Checks the signature and age only. The version must still be compared with the database. */
export async function readSession(token: string | undefined): Promise<Session | null> {
  const secret = key();
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"], requiredClaims: ["exp", "jti"] });
    const { jti: id, version } = payload;
    return typeof id === "string" && typeof version === "string" && uuid.test(id) && uuid.test(version) ? { id, version } : null;
  } catch {
    return null;
  }
}
