// Usage: node scripts/migrate.mjs <database copy, such as dev>
// Applies db/migrations to the copy .env.local points at, if the database says it is the one named.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { neonDb, withoutAddress } from "../src/db/client.ts";
import { openCopy } from "../src/db/copy.ts";
import { applyMigrations, readMigrations } from "../src/db/migrate.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
try {
  // Read the file itself: a setting left over in the Terminal would win over it otherwise.
  const db = await openCopy(process.argv[2], parseEnv(readFileSync(`${root}.env.local`, "utf8")), neonDb);
  const applied = await applyMigrations(db, readMigrations(`${root}db/migrations`));
  console.log(applied.length ? `Applied to ${process.argv[2]}: ${applied.join(", ")}` : `${process.argv[2]} is up to date`);
} catch (error) {
  console.error(withoutAddress(error.message));
  process.exit(1);
}
