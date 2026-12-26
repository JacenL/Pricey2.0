import { after, NextResponse, type NextRequest } from "next/server";
import { cleanJpeg } from "@/look/jpeg";
import { lookRequest } from "@/look/types";
import { currentSession, fromOurSite, refused, unavailable } from "@/server/auth/door";
import { appDb } from "@/server/db";
import { look } from "@/server/look";

export const maxDuration = 30;
const limit = 700_000;

// Bound the stream too, even if the declared length is wrong.
async function body(request: NextRequest) {
  const length = Number(request.headers.get("content-length") ?? Infinity);
  if (!Number.isInteger(length) || length <= 0 || length > limit || !request.body) return null;
  const reader = request.body.getReader();
  const data = Buffer.alloc(length);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > length) {
      await reader.cancel();
      return null;
    }
    data.set(value, offset);
    offset += value.length;
  }
  return offset === length ? JSON.parse(data.toString()) : null;
}

export async function POST(request: NextRequest): Promise<Response> {
  let response: Response;
  try {
    const session = await currentSession(request);
    if (!session) response = refused();
    else {
      const parsed = lookRequest.safeParse(fromOurSite(request) ? await body(request).catch(() => null) : null);
      const file = parsed.success ? Buffer.from(parsed.data.picture, "base64") : null;
      const photo = file && file.length <= 400_000 ? cleanJpeg(file) : null;
      if (!parsed.success || !photo || Math.max(photo.width, photo.height) > 700) {
        response = NextResponse.json({ error: "not a fingerprint from this app" }, { status: 400 });
      } else {
        const { fingerprint, request: id } = parsed.data;
        response = NextResponse.json(await look(appDb(), session.id, id, fingerprint, photo, after));
      }
    }
  } catch {
    response = unavailable(new Error("closer look failed"));
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}
