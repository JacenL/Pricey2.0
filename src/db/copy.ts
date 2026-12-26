import { createHash } from "node:crypto";
import type { Db } from "./client";

/**
 * Which copy has which name: Neon's own number of it, as a SHA-256 because this repo is public. It stands here and
 * not in a settings file, so an old settings file cannot send a change to another copy. Production is not in the
 * list until the lead adds it for the first release.
 */
const copies: Record<string, string> = {
  dev: "c4a2d0adf585d4c165a235638fec751e61bb3c3e827c3ed10dd98f76bc196f46",
};

/** Opens the database copy that was asked for by name, and no other. The database itself is asked which copy it is. */
export async function openCopy(wanted: string | undefined, settings: Record<string, string | undefined>, connect: (url: string) => Db, known = copies): Promise<Db> {
  if (!wanted || !Object.hasOwn(known, wanted)) throw new Error(`Name the database copy to change: ${Object.keys(known).join(" or ")}`);
  const url = settings.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("The settings file has no address in DATABASE_URL_UNPOOLED");
  const db = connect(url);
  const [row] = await db.query<{ id: string | null }>("select current_setting('neon.branch_id', true) as id");
  if (!row?.id || createHash("sha256").update(row.id).digest("hex") !== known[wanted]) throw new Error(`The address in the settings file does not belong to ${wanted}. Nothing was changed.`);
  return db;
}
