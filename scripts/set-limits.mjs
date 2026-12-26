// Usage: node scripts/set-limits.mjs <database copy, such as dev> <dollars a day> <dollars in total> <calls a day for one phone>
// 0 dollars a day pauses every paid call. The amounts stay in the database and out of this public repo.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { neonDb, withoutAddress } from "../src/db/client.ts";
import { openCopy } from "../src/db/copy.ts";

try {
  const [copy, ...amounts] = process.argv.slice(2);
  const [day, total, calls] = amounts.map((amount) => (/^\d{1,4}(\.\d{1,2})?$/.test(amount) ? Number(amount) : NaN));
  if (amounts.length !== 3 || ![day, total, calls].every(Number.isFinite) || !Number.isInteger(calls)) throw new Error("Give three amounts: dollars a day, dollars in total, calls a day for one phone");
  const db = await openCopy(copy, parseEnv(readFileSync(new URL("../.env.local", import.meta.url), "utf8")), neonDb);
  const [now] = await db.query("update budget set day_limit = $1, total_limit = $2, phone_calls = $3 returning round(spent_total / 1000000.0, 2)::text as spent", [Math.round(day * 1e6), Math.round(total * 1e6), calls]);
  console.log(`Limits set on ${copy}. Spent so far, counting open reservations: $${now.spent}`);
} catch (error) {
  console.error(withoutAddress(error.message));
  process.exit(1);
}
