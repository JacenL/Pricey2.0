// Usage: node --env-file=.env.local scripts/set-password.mjs <database copy, such as dev>
// Asks for the new shared password and saves only a slow hash of it. Everyone is signed out.
import { neonDb } from "../src/db/client.ts";
import { hashPassword } from "../src/server/auth/password.ts";

const { NEON_BRANCH: current, DATABASE_URL: url } = process.env;
if (!url || !process.argv[2] || process.argv[2] !== current) {
  console.error(`Name the database copy to change. .env.local points at: ${current ?? "none"}`);
  process.exit(1);
}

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
if (password.length < 12 || password.length > 200) {
  console.error("Use 12 to 200 characters. Nothing was changed.");
  process.exit(1);
}
await neonDb(url).query("select set_password($1)", [await hashPassword(password)]);
console.log(`New password set on ${current}. Everyone is signed out.`);
process.exit(0);
