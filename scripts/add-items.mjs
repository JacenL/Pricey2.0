// Usage:
//   node scripts/add-items.mjs add <copy> <items.json>
//   node scripts/add-items.mjs check <copy> <items.json>
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { addItems, checkItems, formatReport } from "../src/catalogue/add.ts";
import { neonDb, withoutAddress } from "../src/db/client.ts";
import { openCopy } from "../src/db/copy.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const usage = "Usage: node scripts/add-items.mjs <add|check> <copy> <items.json>";
const looksLikeFile = (word) => /\.json$/i.test(word) || existsSync(word);

/** Says exactly what is missing or wrong in what was typed. */
function readArguments([command, copy, file, ...rest]) {
  const fail = (problem) => { throw new Error(`${problem} ${usage}`); };
  if (!command) fail("Say what to do: add or check.");
  if (command !== "add" && command !== "check") fail(`"${command}" is not a command: use add or check.`);
  if (!copy) fail("The database copy and the items file are missing.");
  if (!file) fail(looksLikeFile(copy) ? "The database copy is missing, such as dev." : "The items file is missing.");
  if (rest.length > 0) fail("There is more than a copy and an items file.");
  if (looksLikeFile(copy)) fail("The database copy comes before the items file.");
  return { command, copy, file };
}

function readItems(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`The items file cannot be read: ${file}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The items file is not valid JSON: ${file}`);
  }
}

try {
  const { command, copy, file } = readArguments(process.argv.slice(2));
  const items = readItems(file);
  // Without a settings file a wrong copy name is still named first.
  const settings = existsSync(`${root}.env.local`) ? parseEnv(readFileSync(`${root}.env.local`, "utf8")) : {};
  const today = new Date().toISOString().slice(0, 10);
  const db = await openCopy(copy, settings, neonDb);
  const report = command === "add" ? await addItems(db, items, today) : await checkItems(db, items, today);
  const text = formatReport(report);
  if (text) console.log(text);
  if (report.refused.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(withoutAddress(error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
