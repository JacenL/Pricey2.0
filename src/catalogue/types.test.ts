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
    expect(problems({ basis: "guides", evidenceCount: 2, highCents: 36_000, moreSourceUrls: ["https://guide.example.org/"] })).toEqual([]);
  });

  it.each([
    [{ currency: "EUR" }, "currency"], [{ currency: undefined }, "currency"], [{ sourceUrl: "http://example.com/" }, "sourceUrl"],
    [{ sourceUrl: undefined }, "sourceUrl"], [{ pricedOn: undefined }, "pricedOn"], [{ pricedOn: "2026-02-30" }, "pricedOn"],
    [{ pricedOn: "2026-12-26" }, "pricedOn"], [{ condition: undefined }, "condition"], [{ lowCents: 300, highCents: 420 }, "lowCents"],
    [{ highCents: 4_200_000 }, "lowCents"], [{ lowCents: 300.5 }, "lowCents"], [{ highCents: 20_000 }, "highCents"],
    [{ evidenceCount: 4 }, "evidenceCount"], [{ basis: "retail" }, "basis"], [{ condition: "new" }, "basis"],
    [{ basis: "guides", evidenceCount: 2, highCents: 36_001, moreSourceUrls: ["https://guide.example.org/"] }, "highCents"],
  ])("refuses %j", (change, field) => {
    expect(problems(change)).toContain(field);
  });
});

describe("price guides", () => {
  const guides = (sourceUrl: string, other: string) => problems({ basis: "guides", evidenceCount: 2, highCents: 36_000, sourceUrl, moreSourceUrls: [other] });

  it.each([["https://example.com/a", "https://www.example.com/b"], ["https://example.com/", "https://m.example.com/"], ["https://a.example.co.uk/", "https://b.example.co.uk/"]])("counts %s and %s as one", (a, b) => {
    expect(guides(a, b)).toContain("evidenceCount");
  });

  it.each([["https://example.com/", "https://example.org/"], ["https://one.co.uk/", "https://two.co.uk/"]])("counts %s and %s as two", (a, b) => {
    expect(guides(a, b)).toEqual([]);
  });

  it("refuses broken links without crashing", () => {
    for (const bad of ["x".repeat(2001), "x", "", "http://example.org/", `https://example.org/${"a".repeat(2000)}`]) {
      expect(guides(bad, "https://example.org/")).toContain("sourceUrl");
      expect(guides("https://example.com/", bad)).toContain("moreSourceUrls");
    }
  });
});

describe("personal details (S5.5)", () => {
  const passes = (model: string) => lookInput.safeParse({ category: "other", maker: "Acme", model }).success;

  it.each([
    "demo@example.invalid", "One demo@example.invalid", "https://example.com", "www.example.com", "555-123-4567", "(555) 123-4567", "Call 555 123 4567 now",
    "+44 20 7946 0958", "5551234567", "12 Example Street", "1200 Old Mill Road", "7 High St.", "45 West Oak Ave, Springfield",
  ])("refuses %j", (value) => {
    expect(passes(value)).toBe(false);
    expect(versionInput("laptop").safeParse({ chip: value }).success).toBe(false);
  });

  it.each([
    "WH-1000XM5", "910-005620", "126610LN", "Air Jordan 1 Retro High OG", "1460 Dr. Martens 8-Eye Boot", "RTX 4090 24 GB", "EF 24-105mm f/4L IS II USM", "MX Master 3S",
    "Galaxy S24+ 5G", "Model O-", "Submariner Date 41 mm", "CTL-6100/WL", "911 Carrera 4 GTS", "Street Triple 765 RS", "3 Series 330i xDrive", "990v6 Made in USA",
  ])("accepts %j", (value) => expect(passes(value)).toBe(true));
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
