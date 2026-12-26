import { describe, expect, it } from "vitest";
import { applyMigrations } from "@/db/migrate";
import { emptyDb, migrations } from "./test-db";

describe("applyMigrations", () => {
  it("applies each migration once", async () => {
    const db = await emptyDb();
    expect(await applyMigrations(db, migrations)).toEqual(migrations.map((m) => m.name));
    expect(await applyMigrations(db, migrations)).toEqual([]);
    expect(await applyMigrations(db, [...migrations, { name: "9999_next.sql", sql: "create table later (id int)" }])).toEqual(["9999_next.sql"]);
  });

  it("refuses a migration that was changed after it was applied", async () => {
    const db = await emptyDb();
    await applyMigrations(db, [{ name: "0001_a.sql", sql: "create table a (id int)" }]);
    await expect(applyMigrations(db, [{ name: "0001_a.sql", sql: "create table a (id text)" }])).rejects.toThrow("0001_a.sql was changed after it was applied");
  });

  it("refuses to run when an applied migration was renamed or removed", async () => {
    const db = await emptyDb();
    const sql = "create table if not exists seed (id int); insert into seed values (1);";
    await applyMigrations(db, [{ name: "0001_seed.sql", sql }]);
    for (const files of [[], [{ name: "0001_seed_items.sql", sql }]]) await expect(applyMigrations(db, files)).rejects.toThrow("0001_seed.sql was applied, but its file is gone");
    expect(await db.query("select count(*)::int as n from seed")).toEqual([{ n: 1 }]);
  });

  it("leaves nothing behind when a migration fails halfway", async () => {
    const db = await emptyDb();
    await expect(applyMigrations(db, [{ name: "0001_a.sql", sql: "create table a (id int); select 1 / 0;" }])).rejects.toThrow("division by zero");
    expect(await db.query("select to_regclass('a') as a, (select count(*)::int from schema_migrations) as recorded")).toEqual([{ a: null, recorded: 0 }]);
  });

  it.each([["1_a.sql", ""], ["0001_a'.sql", ""], ["0001_a.sql", "select $run$x$run$"], ["0001_a.sql", "select $migration$x$migration$"]])("refuses the unsafe migration %j %j", async (name, sql) => {
    await expect(applyMigrations(await emptyDb(), [{ name, sql }])).rejects.toThrow(name);
  });
});

it("checks every old hash before running any new SQL, regardless of input order", async () => {
  const db = await emptyDb();
  const first = { name: "0001_first.sql", sql: "create table first (id int)" };
  await applyMigrations(db, [first]);
  await expect(applyMigrations(db, [
    { name: "0002_next.sql", sql: "create table next (id int)" }, { ...first, sql: first.sql + ";" },
  ])).rejects.toThrow("was changed");
  expect(await db.query("select to_regclass('next') as next")).toEqual([{ next: null }]);
});

it("refuses duplicate numbers before running any SQL", async () => {
  const db = await emptyDb();
  await expect(applyMigrations(db, [
    { name: "0001_a.sql", sql: "create table a (id int)" },
    { name: "0001_b.sql", sql: "create table b (id int)" },
  ])).rejects.toThrow(/duplicate.*0001/i);
  expect(await db.query("select to_regclass('a') as a")).toEqual([{ a: null }]);
});

it("refuses to backfill a migration below one already applied", async () => {
  const db = await emptyDb();
  const later = { name: "0002_b.sql", sql: "create table b (id int)" };
  await applyMigrations(db, [later]);
  await expect(applyMigrations(db, [later, { name: "0001_a.sql", sql: "create table a (id int)" }])).rejects.toThrow(/0001_a.sql.*below/);
  expect(await db.query("select to_regclass('a') as a")).toEqual([{ a: null }]);
});

it("applies input in number order", async () => {
  const db = await emptyDb();
  expect(await applyMigrations(db, [
    { name: "0002_b.sql", sql: "insert into a values (1)" },
    { name: "0001_a.sql", sql: "create table a (id int)" },
  ])).toEqual(["0001_a.sql", "0002_b.sql"]);
  expect(await db.query("select * from a")).toEqual([{ id: 1 }]);
});

it("tells each of two runs at the same moment only what it did itself", async () => {
  const db = await emptyDb();
  const one = { name: "0001_a.sql", sql: "create table a (id int)" };
  const applied = await Promise.all([applyMigrations(db, [one]), applyMigrations(db, [one])]);
  expect(applied.flat()).toEqual(["0001_a.sql"]);
});
