import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

describe("readConfig", () => {
  it("reads the port and database name", () => {
    expect(readConfig({ PORT: "3141", DATABASE_NAME: "app_lead" })).toEqual({ port: 3141, databaseName: "app_lead" });
  });

  it("has safe defaults", () => {
    expect(readConfig({})).toEqual({ port: 3000, databaseName: "app_dev" });
  });

  it.each(["0", "65536", "3000.5", "abc", ""])("rejects port %j", (port) => {
    expect(() => readConfig({ PORT: port })).toThrow("PORT");
  });

  it.each(["", "a-b", "x; drop table items", "a".repeat(64)])("rejects database name %j", (name) => {
    expect(() => readConfig({ DATABASE_NAME: name })).toThrow("DATABASE_NAME");
  });
});
