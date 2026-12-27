// Usage:
//   node scripts/add-items.mjs add <copy> <items.json>
//   node scripts/add-items.mjs check <copy> <items.json>
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { addItems, checkItems, formatReport } from "../src/catalogue/add.ts";
import { withoutAddress } from "../src/db/client.ts";
import { openWhole } from "../src/db/copy.ts";
import { neonWhole } from "../src/db/whole.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const usage = "Usage: node scripts/add-items.mjs <add|check> <copy> <items.json>";
const looksLikeFile = (word) => /\.json$/i.test(word) || existsSync(word);

/** Says exactly what is missing or wrong in what was typed, but never repeats it: anything may have been typed there. */
function readArguments([command, copy, file, ...rest]) {
  const fail = (problem) => { throw new Error(`${problem} ${usage}`); };
  if (!command) fail("Say what to do: add or check.");
  if (command !== "add" && command !== "check") fail("The first word is not a command: use add or check.");
  if (!copy) fail("The database copy and the items file are missing.");
  if (!file) fail(looksLikeFile(copy) ? "The database copy is missing, such as dev." : "The items file is missing.");
  if (rest.length > 0) fail("There is more than a copy and an items file.");
  if (looksLikeFile(copy)) fail("The database copy comes before the items file.");
  return { command, copy, file };
}

const notUtf8 = "The items file is not in UTF-8, so letters in it would be saved wrong. Save it again as UTF-8.";
const brokenText = "The items file has a letter in it that was lost before (the sign U+FFFD, or half a character). Correct it first.";

/** A file in another encoding would be read without an error, and its letters saved wrong over the right ones. */
function readItems(file) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch {
    throw new Error("The items file cannot be read.");
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(notUtf8);
  }
  let items;
  let broken = text.includes("\uFFFD");
  try {
    items = JSON.parse(text);
    // "\ufffd" and "\ud800" are plain letters in the file and only become such a sign here.
    JSON.parse(text, (key, value) => {
      if ([key, value].some((part) => typeof part === "string" && (!part.isWellFormed() || part.includes("\uFFFD")))) broken = true;
      return value;
    });
  } catch {
    throw new Error("The items file is not valid JSON.");
  }
  if (broken) throw new Error(brokenText);
  return items;
}

try {
  const { command, copy, file } = readArguments(process.argv.slice(2));
  const items = readItems(file);
  // Without a settings file a wrong copy name is still named first.
  const settings = existsSync(`${root}.env.local`) ? parseEnv(readFileSync(`${root}.env.local`, "utf8")) : {};
  const today = new Date().toISOString().slice(0, 10);
  const whole = openWhole(copy, settings, neonWhole);
  const report = command === "add" ? await addItems(whole, items, today) : await checkItems(whole, items, today);
  const text = formatReport(report);
  if (text) console.log(text);
  if (report.refused.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(withoutAddress(error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
