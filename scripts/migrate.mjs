// Usage: node --env-file=.env.local scripts/migrate.mjs <database copy, such as dev>
// Applies db/migrations. The name must match the copy .env.local points at, so nobody changes the main one by accident.
import { neonDb } from "../src/db/client.ts";
import { applyMigrations, readMigrations } from "../src/db/migrate.ts";

const { NEON_BRANCH: current, DATABASE_URL_UNPOOLED: url } = process.env;
const wanted = process.argv[2];
if (!url || !wanted || wanted !== current) {
  console.error(`Name the database copy to change. .env.local points at: ${current ?? "none"}`);
  process.exit(1);
}
const applied = await applyMigrations(neonDb(url), readMigrations(new URL("../db/migrations", import.meta.url).pathname));
console.log(applied.length ? `Applied to ${current}: ${applied.join(", ")}` : `${current} is up to date`);
