// Usage: node scripts/set-password.mjs <database copy, such as dev>
// Asks for the new shared password and saves only a slow hash of it. Everyone is signed out.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { neonDb, withoutAddress } from "../src/db/client.ts";
import { openCopy } from "../src/db/copy.ts";
import { hashPassword } from "../src/server/auth/password.ts";

const stop = (message) => {
  console.error(message);
  process.exit(1);
};
const db = await openCopy(process.argv[2], parseEnv(readFileSync(new URL("../.env.local", import.meta.url), "utf8")), neonDb).catch((error) => stop(withoutAddress(error.message)));

/** Reads one line without showing it. */
async function ask(question) {
  const { stdin, stderr } = process;
  if (stdin.isTTY) stderr.write(question);
  stdin.setRawMode?.(true);
  let line = "";
  try {
    for await (const chunk of stdin) {
      for (const letter of chunk.toString()) {
        if (letter === "\r" || letter === "\n") return line;
        if (letter === "\u0003") process.exit(130);
        line = letter === "\u007f" ? line.slice(0, -1) : line + letter;
      }
    }
    return line;
  } finally {
    stdin.setRawMode?.(false);
    if (stdin.isTTY) stderr.write("\n");
  }
}

const password = await ask("New password (12 characters or more, it stays hidden): ");
if (password.length < 12 || password.length > 200) stop("Use 12 to 200 characters. Nothing was changed.");
await db.query("select set_password($1)", [await hashPassword(password)]);
console.log(`New password set on ${process.argv[2]}. Everyone is signed out.`);
process.exit(0);
