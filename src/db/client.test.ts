import { neon } from "@neondatabase/serverless";
import { afterEach, expect, it, vi } from "vitest";
import { neonDb, withoutAddress } from "./client";

afterEach(() => { vi.unstubAllGlobals(); });

const broken = [
  "postgres://user:hidden-word@db.example.com:99999/x", "postgres://user:hidden-word@", "postgres://user:hidden-word@db.example.com", "postgres://hidden-word@db.example.com/x",
  "https://user:hidden-word@db.example.com/x", "hidden-word", "", "postgres://a user:hidden-word@db.example.123/x", "postgres://user:hidden-word@db.example.123/x", "postgres://user:hidden-word @db.example.com/x",
  "postgres://user:hidden-word@db.example.com/x\n", "\u0001postgres://user:hidden-word@db.example.com/x", "postgres://user:hidden-word@db.example.com/x\u0001", "postgres://user:hidden-word\u00e9@db.example.com/x",
  "postgres://user:hidden-word%zz@db.example.com/x", "postgres://user:hidden-word@db.example.com/x#y", "postgres://user:hidden-word@db.example.com/x?a=\u200b", "postgres://user:hidden@word@db.example.com/x",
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

it("never repeats a good address either, whatever fetch says", async () => {
  const url = "postgresql://us%40er:hidden-word@ep-a-1.us-east-1.aws.example.com:5432/x?sslmode=require&channel_binding=require";
  vi.stubGlobal("fetch", async () => { throw new TypeError(`"${url}" is an invalid header value`); });
  const error = await neonDb(url).query("select 1").catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  expect(JSON.stringify([String(error), Object.entries(error as Error), String((error as Error).cause), (error as Error).stack])).not.toContain("hidden-word");
  expect(String(error)).toContain("(database address)");
});
