import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { openCopy } from "./copy";

const known = { dev: createHash("sha256").update("br-dev").digest("hex") };
const settings = { DATABASE_URL_UNPOOLED: "postgres://dev" };
const connect = (id: string | null) => vi.fn(() => ({ query: async <Row>() => [{ id }] as Row[] }));

it("opens the copy that was named", async () => {
  const open = connect("br-dev");
  await openCopy("dev", settings, open, known);
  expect(open).toHaveBeenCalledExactlyOnceWith("postgres://dev");
});

it("does not even connect when an unknown copy, or none, is named, or there is no address", async () => {
  const open = connect("br-dev");
  for (const wanted of [undefined, "", "production", "constructor"]) await expect(openCopy(wanted, settings, open, known)).rejects.toThrow("Name the database copy to change: dev");
  await expect(openCopy("dev", {}, open, known)).rejects.toThrow("no address");
  expect(open).not.toHaveBeenCalled();
});

it.each(["br-production", "br-other", null])("refuses an address that belongs to %j, whatever the settings file calls it", async (id) => {
  const stale = { ...settings, NEON_BRANCH: "dev", NEON_BRANCH_ID: id ?? undefined };
  await expect(openCopy("dev", stale, connect(id), known)).rejects.toThrow("does not belong to dev");
});

it("cannot change production until it is added to the list", async () => {
  await expect(openCopy("production", settings, connect("br-production"))).rejects.toThrow("Name the database copy to change: dev");
});
