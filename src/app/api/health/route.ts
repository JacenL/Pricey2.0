import { after } from "next/server";
import { readConfig } from "@/lib/config";
import { withDoor } from "@/server/auth/door";
import { runCleanup } from "@/server/cleanup";

export const dynamic = "force-dynamic";

/** Says whether this copy of the app is set up correctly, without revealing any settings. */
export const GET = withDoor(() => {
  try {
    readConfig(process.env);
    after(() => runCleanup());
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
});
