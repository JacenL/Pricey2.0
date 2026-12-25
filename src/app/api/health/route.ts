import { readConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

/** Says whether this copy of the app is set up correctly, without revealing any settings. */
export function GET() {
  try {
    readConfig(process.env);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
}
