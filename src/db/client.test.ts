import { neon } from "@neondatabase/serverless";
import { expect, it } from "vitest";
import { neonDb, withoutAddress } from "./client";

const broken = [
  "postgres://user:hidden-word@db.example.com:99999/x", "postgres://user:hidden-word@", "postgres://user:hidden-word@db.example.com", "postgres://hidden-word@db.example.com/x",
  "https://user:hidden-word@db.example.com/x", "hidden-word", "", "postgres://a user:hidden-word@db.example.123/x", "postgres://user:hidden-word@db.example.123/x", "postgres://user:hidden-word @db.example.com/x",
  "postgres://user:hidden-word@db.example.com/x\n",
];

it.each(broken)("refuses the address %j without repeating it", async (url) => {
  const error = await (async () => neonDb(url).query("select 1"))().catch(String);
  expect(error).toBe("Error: The database address is not valid");
});

it("is needed, because the package repeats the address", async () => {
  expect(await (async () => neon(broken[0]!).query("select 1"))().catch(String)).toContain("hidden-word");
});

it("takes addresses out of messages", () => {
  expect(withoutAddress("cannot reach postgresql://u:p@h/x now")).toBe("cannot reach (database address) now");
});
