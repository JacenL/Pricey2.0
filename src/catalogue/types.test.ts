import { describe, expect, it } from "vitest";
import { lookInput, priceInput, versionInput } from "./types";

const used = {
  condition: "used", currency: "USD", lowCents: 30_000, highCents: 42_000, basis: "listings", evidenceCount: 5,
  sourceUrl: "https://example.com/phones", sourceName: "Example", pricedOn: "2026-12-25",
};
const problems = (change: object) => {
  const result = priceInput("phone", "2026-12-25").safeParse({ ...used, ...change });
  return result.success ? [] : result.error.issues.map((issue) => String(issue.path[0]));
};

describe("priceInput (S5.2)", () => {
  it("accepts used, new and guide prices", () => {
    expect(priceInput("phone", "2026-12-25").parse(used)).toMatchObject({ provider: "web", moreSourceUrls: [] });
    expect(problems({ condition: "new", basis: "retail", evidenceCount: 1 })).toEqual([]);
    expect(problems({ basis: "guides", evidenceCount: 2, moreSourceUrls: ["https://guide.example.org/"] })).toEqual([]);
  });

  it.each([
    [{ currency: "EUR" }, "currency"], [{ currency: undefined }, "currency"], [{ sourceUrl: "http://example.com/" }, "sourceUrl"],
    [{ sourceUrl: undefined }, "sourceUrl"], [{ pricedOn: undefined }, "pricedOn"], [{ pricedOn: "2026-02-30" }, "pricedOn"],
    [{ pricedOn: "2026-12-26" }, "pricedOn"], [{ condition: undefined }, "condition"], [{ lowCents: 300, highCents: 420 }, "lowCents"],
    [{ highCents: 4_200_000 }, "lowCents"], [{ lowCents: 300.5 }, "lowCents"], [{ highCents: 20_000 }, "highCents"],
    [{ evidenceCount: 4 }, "evidenceCount"], [{ basis: "retail" }, "basis"], [{ condition: "new" }, "basis"],
    [{ basis: "guides", evidenceCount: 2, moreSourceUrls: ["https://www.example.com/other"] }, "evidenceCount"],
  ])("refuses %j", (change, field) => {
    expect(problems(change)).toContain(field);
  });
});

describe("names and versions", () => {
  it("trims names and refuses empty, invisible or extra parts", () => {
    expect(lookInput.parse({ category: "watch", maker: " Rolex ", model: "Submariner" }).maker).toBe("Rolex");
    for (const change of [{ maker: " " }, { model: "a\u0000b" }, { model: "a\u200bb" }, { category: "house" }, { note: "x" }]) {
      expect(lookInput.safeParse({ category: "watch", maker: "Rolex", model: "Submariner", ...change }).success).toBe(false);
    }
  });

  it("allows only what sets versions apart in the category", () => {
    expect(versionInput("phone").parse({ storage: " 256 GB " })).toEqual({ storage: "256 GB" });
    expect(versionInput("phone").parse({})).toEqual({});
    expect(versionInput("phone").safeParse({ colour: "blue" }).success).toBe(false);
    expect(versionInput("car").parse({ year: "2019", trim: "SE", mileage: "30,000 to 60,000" })).toHaveProperty("year", "2019");
    expect(versionInput("car").safeParse({ year: "19" }).success).toBe(false);
    expect(versionInput("car").safeParse({ mileage: "about 40k" }).success).toBe(false);
  });
});
