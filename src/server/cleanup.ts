import type { Db } from "@/db/client";
import { logProblem } from "@/server/auth/door";
import { appDb } from "@/server/db";

/** Deletes old rows once per UTC day. Failures are logged and never thrown. */
export async function runCleanup(db: () => Db = appDb): Promise<boolean> {
  try {
    const [row] = await db().query<{ cleaned: boolean }>("select clean_up() as cleaned");
    return row?.cleaned ?? false;
  } catch (error) {
    logProblem(error);
    return false;
  }
}
