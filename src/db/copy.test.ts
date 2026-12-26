import { expect, it, vi } from "vitest";
import { openCopy } from "./copy";

const settings = { NEON_BRANCH: "dev", NEON_BRANCH_ID: "br-dev", DATABASE_URL_UNPOOLED: "postgres://dev" };
const connect = (id: string | null) => vi.fn(() => ({ query: async <Row>() => [{ id }] as Row[] }));

it("opens the copy that was named", async () => {
  const open = connect("br-dev");
  await openCopy("dev", settings, open);
  expect(open).toHaveBeenCalledExactlyOnceWith("postgres://dev");
});

it("does not even connect when another copy, or none, is named", async () => {
  const open = connect("br-dev");
  for (const wanted of [undefined, "", "production"]) await expect(openCopy(wanted, settings, open)).rejects.toThrow("points at: dev");
  for (const missing of Object.keys(settings)) await expect(openCopy("dev", { ...settings, [missing]: undefined }, open)).rejects.toThrow("Name the database copy");
  expect(open).not.toHaveBeenCalled();
});

it.each(["br-production", null])("refuses an address that belongs to %j", async (id) => {
  await expect(openCopy("dev", settings, connect(id))).rejects.toThrow("does not belong to dev");
});
