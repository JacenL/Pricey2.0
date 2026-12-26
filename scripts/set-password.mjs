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

/** Reads one line for each question, without showing it. */
async function ask(questions) {
  const { stdin, stderr } = process;
  const show = (text) => stdin.isTTY && stderr.write(text);
  const answers = [];
  let letters = [];
  stdin.setEncoding("utf8");
  stdin.setRawMode?.(true);
  show(questions[0]);
  try {
    for await (const chunk of stdin) {
      for (const letter of chunk) {
        if (letter === "\u0003") process.exit(130);
        if (letter === "\r" || letter === "\n") {
          show("\n");
          answers.push(letters.join(""));
          letters = [];
          if (answers.length === questions.length) return answers;
          show(questions[answers.length]);
        } else if (letter === "\u007f") letters.pop();
        else letters.push(letter);
      }
    }
    return [...answers, letters.join("")];
  } finally {
    stdin.setRawMode?.(false);
  }
}

// Typed by a person, it is asked twice, because a mistake would keep everyone out.
const [password, again = password] = await ask(["New password (12 characters or more, it stays hidden): ", "The same once more: "].slice(0, process.stdin.isTTY ? 2 : 1));
if (password !== again) stop("The two were not the same. Nothing was changed.");
if (/\p{Cc}/u.test(password)) stop("That holds a key that is not a letter, such as an arrow or tab. Nothing was changed.");
if (password.length < 12 || password.length > 200) stop("Use 12 to 200 characters. Nothing was changed.");
await db.query("select set_password($1)", [await hashPassword(password)]);
console.log(`New password set on ${process.argv[2]}. Everyone is signed out.`);
process.exit(0);
