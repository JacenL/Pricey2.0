import type { Db } from "./client";

/**
 * Opens the database copy that was asked for by name, and no other. `settings` must come from the settings
 * file alone. The database is asked which copy it is, so an address of another copy is refused.
 */
export async function openCopy(wanted: string | undefined, settings: Record<string, string | undefined>, connect: (url: string) => Db): Promise<Db> {
  const { NEON_BRANCH: name, NEON_BRANCH_ID: id, DATABASE_URL_UNPOOLED: url } = settings;
  if (!wanted || !name || !id || !url || wanted !== name) throw new Error(`Name the database copy to change. The settings file points at: ${name ?? "none"}`);
  const db = connect(url);
  const [row] = await db.query<{ id: string | null }>("select current_setting('neon.branch_id', true) as id");
  if (row?.id !== id) throw new Error(`The address in the settings file does not belong to ${name}. Nothing was changed.`);
  return db;
}
