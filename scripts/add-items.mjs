// Usage:
//   node scripts/add-items.mjs add <copy> <items.json>
//   node scripts/add-items.mjs check <copy> <items.json>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { addItems, checkItems, formatReport } from "../src/catalogue/add.ts";
import { neonDb, withoutAddress } from "../src/db/client.ts";
import { openCopy } from "../src/db/copy.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
try {
  const [command, copy, file] = process.argv.slice(2);
  if (command !== "add" && command !== "check") {
    throw new Error("Usage: node scripts/add-items.mjs <add|check> <copy> <items.json>");
  }
  if (!copy) {
    throw new Error("Name the database copy, such as dev.");
  }
  if (!file) {
    throw new Error("Give the path to the items JSON file.");
  }

  const items = JSON.parse(readFileSync(file, "utf8"));
  const today = new Date().toISOString().slice(0, 10);
  const db = await openCopy(copy, parseEnv(readFileSync(`${root}.env.local`, "utf8")), neonDb);
  const report = command === "add" ? await addItems(db, items, today) : await checkItems(db, items, today);
  const text = formatReport(report);
  if (text) console.log(text);
  if (report.refused.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(withoutAddress(error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
