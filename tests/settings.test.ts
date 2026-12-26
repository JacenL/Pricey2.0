import { readdirSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { emptyDb, localServer } from "./test-db";

afterEach(() => vi.unstubAllEnvs());

it("names every setting the app reads in .env.example, and holds no secret", () => {
  const code = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((file) => /(?<!\.test)\.tsx?$/.test(file)).map((file) => readFileSync(`src/${file}`, "utf8")).join("\n");
  const read = new Set([...code.matchAll(/\b(?:env|settings)\.([A-Z][A-Z_]+)/g)].map((match) => match[1]!));
  for (const fromTheHost of ["NODE_ENV", "VERCEL", "VERCEL_ENV"]) read.delete(fromTheHost);
  const example = parseEnv(readFileSync(".env.example", "utf8"));
  expect(Object.keys(example).sort()).toEqual([...read].sort());
  expect(Object.fromEntries(Object.entries(example).filter(([, value]) => value))).toEqual({ PORT: "3000", DATABASE_NAME: "app_dev" });
});

it("lets the tests use only a database on the same computer", async () => {
  expect(localServer("postgres://postgres:word@localhost:5432/postgres")).toMatchObject({ host: "localhost", port: 5432, user: "postgres", password: "word" });
  for (const address of ["postgres://db.example.invalid/postgres", "postgres://localhost/postgres?host=db.example.invalid", "postgres://localhost/postgres#x", "postgres://%2Fvar%2Frun/postgres", "socket://localhost/postgres"]) {
    expect(() => localServer(address), address).toThrow("same computer");
    vi.stubEnv("TEST_DATABASE_URL", address);
    await expect(emptyDb(), address).rejects.toThrow("same computer");
  }
});
