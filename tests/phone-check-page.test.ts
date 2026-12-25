import { afterEach, describe, expect, it, vi } from "vitest";
import Page from "../src/app/phone-check/page";

describe("the phone check page", () => {
  afterEach(() => void vi.unstubAllEnvs());

  it("does not exist on the main address", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(() => Page()).toThrow(/NOT_FOUND|404/);
  });

  it.each(["preview", "development", undefined])("opens when the address is %s", (kind) => {
    vi.stubEnv("VERCEL_ENV", kind);
    expect(Page()).toBeTruthy();
  });
});
