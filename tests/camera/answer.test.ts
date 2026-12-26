import { describe, expect, it } from "vitest";
import { boxNames, fullName, hasVersions, onlyVersion, readAnswer, versionName } from "@/camera/answer";
import { categories, categoryNames } from "@/catalogue/types";
import type { Item, Price } from "@/match/types";
import { priceTag } from "@/price/tag";

const price: Price = { condition: "new", lowCents: 100, highCents: 200, basis: "retail", pricedOn: "2026-12-25", sourceUrl: "https://example.com/a", sourceName: "Example", sourceCredit: null };
const item = (change: Partial<Item> = {}): Item => ({ id: "1", category: "phone", maker: "Acme", model: "One", versions: [{ id: "2", details: { storage: "128 GB" }, prices: [price] }], ...change });
const known = (one: unknown) => ({ answer: "known", item: one });

describe("the server's answer", () => {
  it("is taken as it is when it is right", () => {
    expect(readAnswer(known(item()))).toEqual(known(item()));
    expect(readAnswer({ answer: "unsure", choices: [] })).toEqual({ answer: "unsure", choices: [] });
  });

  it.each(categoryNames)("knows the category %s", (category) => {
    expect(readAnswer(known(item({ category })))).not.toBeNull();
  });

  it.each<[string, unknown]>([
    ["nothing", null],
    ["an error", { error: "unavailable" }],
    ["an unknown answer", { answer: "maybe", item: item() }],
    ["a known item without a price", known(item({ versions: [{ id: "2", details: {}, prices: [] }] }))],
    ["a link that is no web address", known(item({ versions: [{ id: "2", details: {}, prices: [{ ...price, sourceUrl: "javascript:alert(1)" }] }] }))],
    ["a date that is none", known(item({ versions: [{ id: "2", details: {}, prices: [{ ...price, pricedOn: "yesterday" }] }] }))],
    ["a price of nothing", known(item({ versions: [{ id: "2", details: {}, prices: [{ ...price, lowCents: 0 }] }] }))],
    ["a price range the wrong way round", known(item({ versions: [{ id: "2", details: {}, prices: [{ ...price, lowCents: 201 }] }] }))],
    ["four choices", { answer: "unsure", choices: [item(), item(), item(), item()] }],
  ])("is refused when it is %s", (_, body) => {
    expect(readAnswer(body)).toBeNull();
  });
});

describe("names", () => {
  it("does not say the maker twice", () => {
    expect(fullName(item())).toBe("Acme One");
    expect(fullName(item({ model: "Acme One" }))).toBe("Acme One");
    expect(fullName(item({ maker: "On", model: "One" }))).toBe("On One");
  });

  it.each(categoryNames)("names a version of a %s like the tag does", (category) => {
    // Backwards, as a database without an order could send them.
    const details = Object.fromEntries([...categories[category].versionBy].reverse().map((key) => [key, `the ${key}`]));
    const tag = priceTag([{ id: "1", details, prices: [price] }, { id: "2", details: {}, prices: [] }], "2026-12-26");
    expect(tag.lines[0]!.onlyFor).toBe(`Price is for ${versionName({ details })}`);
    const basic = priceTag([{ id: "1", details, prices: [] }, { id: "2", details: {}, prices: [price] }], "2026-12-26");
    expect(basic.lines[0]!.onlyFor).toBe(`Price is for ${versionName({ details: {} })}`);
  });

  it("says which version a price is for, also when we know only one (S3.6)", () => {
    expect(onlyVersion(item())).toBe("Price is for 128 GB");
    expect(hasVersions(item())).toBe(true);
    const plain = item({ versions: [{ id: "2", details: {}, prices: [price] }] });
    expect([onlyVersion(plain), hasVersions(plain)]).toEqual([null, false]);
  });

  it("gives every box its own name", () => {
    expect(boxNames([{ id: 1, category: "phone" }, { id: 2, category: null }, { id: 3, category: "phone" }, { id: 4, category: "other" }])).toEqual(["Phone", "Thing", "Phone 2", "Thing 2"]);
  });
});
