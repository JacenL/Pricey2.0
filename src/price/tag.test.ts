import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { priceTag, type Price, type Version } from "./tag";

function makePrice(overrides: Partial<Price> = {}): Price {
  return {
    condition: "new",
    lowCents: 18000,
    highCents: 24000,
    basis: "retail",
    pricedOn: "2026-12-25",
    sourceUrl: "https://example.com/item",
    sourceName: "Example Store",
    sourceCredit: null,
    ...overrides,
  };
}

function makeVersion(overrides: Partial<Version> = {}): Version {
  return {
    id: "v1",
    details: { storage: "128 GB" },
    prices: [makePrice()],
    ...overrides,
  };
}

describe("priceTag", () => {
  it("returns an empty tag when there are no versions or no prices", () => {
    expect(priceTag([], "2026-12-25")).toEqual({
      lines: [],
      dependsOn: null,
    });
    expect(priceTag([makeVersion({ prices: [] })], "2026-12-25")).toEqual({
      lines: [],
      dependsOn: null,
    });
  });

  it("orders new before used and leaves out missing conditions (S4.1, S4.2)", () => {
    const version = makeVersion({
      prices: [
        makePrice({
          condition: "used",
          lowCents: 12000,
          highCents: 15000,
          basis: "listings",
          sourceUrl: "https://example.com/used",
          sourceName: "Resale Site",
          sourceCredit: "Data from Resale Site",
          pricedOn: "2026-12-20",
        }),
        makePrice({
          condition: "new",
          lowCents: 19900,
          highCents: 19900,
          sourceUrl: "https://example.com/new",
          sourceName: "Maker Store",
          sourceCredit: null,
          pricedOn: "2026-12-25",
        }),
      ],
    });

    const tag = priceTag([version], "2026-12-25");
    expect(tag).toEqual({
      lines: [
        {
          condition: "new",
          amount: "$199",
          age: null,
          onlyFor: null,
          sources: [
            {
              name: "Maker Store",
              url: "https://example.com/new",
              credit: null,
              checked: "Dec 25, 2026",
            },
          ],
        },
        {
          condition: "used",
          amount: "$120 to $150",
          age: null,
          onlyFor: null,
          sources: [
            {
              name: "Resale Site",
              url: "https://example.com/used",
              credit: "Data from Resale Site",
              checked: "Dec 20, 2026",
            },
          ],
        },
      ],
      dependsOn: null,
    });

    const usedOnly = priceTag(
      [makeVersion({ prices: [makePrice({ condition: "used", lowCents: 9900, highCents: 9900 })] })],
      "2026-12-25",
    );
    expect(usedOnly.lines.map((l) => l.condition)).toEqual(["used"]);

    const newOnly = priceTag(
      [makeVersion({ prices: [makePrice({ condition: "new", lowCents: 9900, highCents: 9900 })] })],
      "2026-12-25",
    );
    expect(newOnly.lines.map((l) => l.condition)).toEqual(["new"]);
  });

  it("formats dollars with commas, rounding, and cents under $10", () => {
    const cases: Array<[number, number, string]> = [
      [400, 400, "$4"],
      [450, 450, "$4.50"],
      [999, 999, "$9.99"],
      [1000, 1000, "$10"],
      [999, 1000, "$9.99 to $10"],
      [1000, 1049, "$10"],
      [1049, 1050, "$10 to $11"],
      [129900, 129900, "$1,299"],
      [129910, 129940, "$1,299"],
      [129940, 129960, "$1,299 to $1,300"],
      [18000, 24000, "$180 to $240"],
    ];

    for (const [lowCents, highCents, expected] of cases) {
      const tag = priceTag([makeVersion({ prices: [makePrice({ lowCents, highCents })] })], "2026-12-25");
      expect(tag.lines[0]?.amount, `${lowCents}-${highCents}`).toBe(expected);
    }
  });

  it("marks age at 30/31 and 180/181 day borders and treats future dates as today (S4.3)", () => {
    const today = "2026-12-25";
    expect(priceTag([makeVersion({ prices: [makePrice({ pricedOn: "2026-12-30" })] })], today).lines[0]?.age).toBeNull();
    expect(priceTag([makeVersion({ prices: [makePrice({ pricedOn: "2026-11-25" })] })], today).lines[0]?.age).toBeNull(); // 30 days
    expect(priceTag([makeVersion({ prices: [makePrice({ pricedOn: "2026-11-24" })] })], today).lines[0]?.age).toBe("31 days old");
    expect(priceTag([makeVersion({ prices: [makePrice({ pricedOn: "2026-06-28" })] })], today).lines[0]?.age).toBe("180 days old");
    expect(priceTag([makeVersion({ prices: [makePrice({ pricedOn: "2026-06-27" })] })], today).lines[0]?.age).toBe("last known price"); // 181 days
  });

  it("uses the oldest price for a line's age", () => {
    const versions = [
      makeVersion({ id: "v1", details: { storage: "128 GB" }, prices: [makePrice({ pricedOn: "2026-12-20" })] }),
      makeVersion({ id: "v2", details: { storage: "256 GB" }, prices: [makePrice({ pricedOn: "2026-11-10" })] }), // 45 days old
    ];
    expect(priceTag(versions, "2026-12-25").lines[0]?.age).toBe("45 days old");
  });

  it("deduplicates sources by URL in version order (S4.1)", () => {
    const versions = [
      makeVersion({
        id: "v1",
        prices: [
          makePrice({ sourceUrl: "https://example.com/a", sourceName: "First", sourceCredit: "Credit A", pricedOn: "2026-12-01" }),
          makePrice({ sourceUrl: "https://example.com/b", sourceName: "Second", pricedOn: "2026-12-02" }),
        ],
      }),
      makeVersion({
        id: "v2",
        prices: [
          makePrice({ sourceUrl: "https://example.com/a", sourceName: "Duplicate A", pricedOn: "2026-12-20" }),
          makePrice({ sourceUrl: "https://example.com/c", sourceName: "Third", pricedOn: "2026-12-03" }),
        ],
      }),
    ];

    expect(priceTag(versions, "2026-12-25").lines[0]?.sources).toEqual([
      { name: "First", url: "https://example.com/a", credit: "Credit A", checked: "Dec 1, 2026" },
      { name: "Second", url: "https://example.com/b", credit: null, checked: "Dec 2, 2026" },
      { name: "Third", url: "https://example.com/c", credit: null, checked: "Dec 3, 2026" },
    ]);
  });

  it("shows full range, dependsOn, and narrows with chosen (S3.6)", () => {
    const versions = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB" },
        prices: [makePrice({ lowCents: 99900, highCents: 99900, sourceUrl: "https://example.com/128" })],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB" },
        prices: [makePrice({ lowCents: 109900, highCents: 119900, sourceUrl: "https://example.com/256" })],
      }),
    ];

    expect(priceTag(versions, "2026-12-25")).toMatchObject({
      lines: [{ condition: "new", amount: "$999 to $1,199", onlyFor: null }],
      dependsOn: "Depends on storage",
    });

    expect(priceTag(versions, "2026-12-25", "v2")).toMatchObject({
      lines: [{ condition: "new", amount: "$1,099 to $1,199", onlyFor: null }],
      dependsOn: null,
    });
  });

  it("returns null dependsOn when all prices are the same, even if details differ", () => {
    const versions = [
      makeVersion({ id: "v1", details: { colourway: "Red" }, prices: [makePrice({ lowCents: 15000, highCents: 15000 })] }),
      makeVersion({ id: "v2", details: { colourway: "Blue" }, prices: [makePrice({ lowCents: 15000, highCents: 15000 })] }),
    ];
    expect(priceTag(versions, "2026-12-25").dependsOn).toBeNull();
  });

  it("maps mobileData and colourway labels, preserves order, and counts missing details as different", () => {
    const carVersions = [
      makeVersion({ id: "c1", details: { year: "2022", trim: "LX", mileage: "30k" }, prices: [makePrice({ lowCents: 1800000, highCents: 1900000 })] }),
      makeVersion({ id: "c2", details: { year: "2024", trim: "LX", mileage: "10k" }, prices: [makePrice({ lowCents: 2200000, highCents: 2300000 })] }),
    ];
    expect(priceTag(carVersions, "2026-12-25").dependsOn).toBe("Depends on year and mileage");

    const tabletVersions = [
      makeVersion({ id: "t1", details: { storage: "128 GB", mobileData: "Wi-Fi + Cellular" }, prices: [makePrice({ lowCents: 74900, highCents: 74900 })] }),
      makeVersion({ id: "t2", details: { storage: "128 GB" }, prices: [makePrice({ lowCents: 59900, highCents: 59900 })] }),
    ];
    expect(priceTag(tabletVersions, "2026-12-25").dependsOn).toBe("Depends on mobile data");

    const sneakerVersions = [
      makeVersion({ id: "s1", details: { colourway: "Panda" }, prices: [makePrice({ lowCents: 11500, highCents: 11500 })] }),
      makeVersion({ id: "s2", details: { colourway: "Chicago" }, prices: [makePrice({ lowCents: 22000, highCents: 22000 })] }),
    ];
    expect(priceTag(sneakerVersions, "2026-12-25").dependsOn).toBe("Depends on colors");
  });

  it("formats onlyFor per line for one, two, three, four+, multi-detail, and basic versions (S3.6)", () => {
    const v1 = makeVersion({ id: "v1", details: { storage: "128 GB" }, prices: [makePrice()] });
    const v2 = makeVersion({ id: "v2", details: { storage: "256 GB" }, prices: [makePrice()] });
    const v3 = makeVersion({ id: "v3", details: { storage: "512 GB" }, prices: [makePrice()] });
    const v4 = makeVersion({ id: "v4", details: { storage: "1 TB" }, prices: [makePrice()] });
    const empty = makeVersion({ id: "u1", details: { storage: "2 TB" }, prices: [] });

    expect(priceTag([v1, empty], "2026-12-25").lines[0]?.onlyFor).toBe("Price is for 128 GB");
    expect(priceTag([v1, v2, empty], "2026-12-25").lines[0]?.onlyFor).toBe(
      "Price is for 128 GB and 256 GB",
    );
    expect(priceTag([v1, v2, v3, empty], "2026-12-25").lines[0]?.onlyFor).toBe(
      "Price is for 128 GB, 256 GB and 512 GB",
    );
    expect(priceTag([v1, v2, v3, v4, empty], "2026-12-25").lines[0]?.onlyFor).toBe(
      "Price is for 4 of 5 versions",
    );

    const basic = makeVersion({ id: "b1", details: {}, prices: [makePrice()] });
    expect(priceTag([basic, empty], "2026-12-25").lines[0]?.onlyFor).toBe(
      "Price is for the basic version",
    );

    // single version with several details names them all
    const car1 = makeVersion({ id: "c1", details: { year: "2022", trim: "LX" }, prices: [makePrice()] });
    const car2 = makeVersion({ id: "c2", details: { year: "2023", trim: "EX" }, prices: [makePrice()] });
    const carEmpty = makeVersion({ id: "c3", details: { year: "2024", trim: "SX" }, prices: [] });
    expect(priceTag([car1, carEmpty], "2026-12-25").lines[0]?.onlyFor).toBe("Price is for 2022, LX");
    // two or more when one has several details -> count
    expect(priceTag([car1, car2, carEmpty], "2026-12-25").lines[0]?.onlyFor).toBe(
      "Price is for 2 of 3 versions",
    );

    // per-condition onlyFor
    const newOnly = makeVersion({
      id: "n1",
      details: { storage: "128 GB" },
      prices: [makePrice({ condition: "new", lowCents: 10000, highCents: 10000 })],
    });
    const usedOnly = makeVersion({
      id: "u2",
      details: { storage: "256 GB" },
      prices: [makePrice({ condition: "used", lowCents: 5000, highCents: 5000 })],
    });
    expect(priceTag([newOnly, usedOnly], "2026-12-25").lines.map((l) => [l.condition, l.onlyFor])).toEqual([
      ["new", "Price is for 128 GB"],
      ["used", "Price is for 256 GB"],
    ]);

    // chosen clears onlyFor
    expect(priceTag([v1, empty], "2026-12-25", "v1").lines[0]?.onlyFor).toBeNull();
    // missing chosen id yields empty lines
    expect(priceTag([v1], "2026-12-25", "missing")).toEqual({
      lines: [],
      dependsOn: null,
    });
  });

  it("keeps the first non-null credit among prices sharing a source link", () => {
    const versions = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB" },
        prices: [
          makePrice({
            sourceUrl: "https://example.com/shared",
            sourceName: "Shared Store",
            sourceCredit: null,
            pricedOn: "2026-12-25",
          }),
        ],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB" },
        prices: [
          makePrice({
            sourceUrl: "https://example.com/shared",
            sourceName: "Second Entry",
            sourceCredit: "First Credit",
            pricedOn: "2026-12-20",
          }),
        ],
      }),
      makeVersion({
        id: "v3",
        details: { storage: "512 GB" },
        prices: [
          makePrice({
            sourceUrl: "https://example.com/shared",
            sourceName: "Third Entry",
            sourceCredit: "Later Credit",
            pricedOn: "2026-12-21",
          }),
        ],
      }),
    ];

    expect(priceTag(versions, "2026-12-25").lines[0]?.sources).toEqual([
      {
        name: "Shared Store",
        url: "https://example.com/shared",
        credit: "First Credit",
        checked: "Dec 20, 2026",
      },
    ]);
  });

  it("orders details in dependsOn using all versions regardless of version order", () => {
    const carA = makeVersion({
      id: "a",
      details: { mileage: "30k" },
      prices: [makePrice({ condition: "used", lowCents: 1800000, highCents: 1800000 })],
    });
    const carB = makeVersion({
      id: "b",
      details: { year: "2024", mileage: "10k" },
      prices: [makePrice({ condition: "used", lowCents: 2200000, highCents: 2200000 })],
    });
    expect(priceTag([carA, carB], "2026-12-25").dependsOn).toBe("Depends on year and mileage");
    expect(priceTag([carB, carA], "2026-12-25").dependsOn).toBe("Depends on year and mileage");

    const tabletA = makeVersion({
      id: "t1",
      details: { storage: "128 GB" },
      prices: [makePrice({ lowCents: 59900, highCents: 59900 })],
    });
    const tabletB = makeVersion({
      id: "t2",
      details: { mobileData: "Wi-Fi + Cellular", storage: "256 GB" },
      prices: [makePrice({ lowCents: 84900, highCents: 84900 })],
    });
    expect(priceTag([tabletA, tabletB], "2026-12-25").dependsOn).toBe(
      "Depends on mobile data and storage",
    );

    const unpricedSettler = makeVersion({
      id: "u",
      details: { year: "2022", mileage: "50k" },
      prices: [],
    });
    const onlyMileage = makeVersion({
      id: "m",
      details: { mileage: "30k" },
      prices: [makePrice({ condition: "used", lowCents: 1800000, highCents: 1800000 })],
    });
    const onlyYear = makeVersion({
      id: "y",
      details: { year: "2024" },
      prices: [makePrice({ condition: "used", lowCents: 2200000, highCents: 2200000 })],
    });
    expect(priceTag([unpricedSettler, onlyMileage, onlyYear], "2026-12-25").dependsOn).toBe(
      "Depends on year and mileage",
    );

    const contra1 = makeVersion({
      id: "x1",
      details: { first: "1", second: "1" },
      prices: [makePrice({ lowCents: 10000, highCents: 10000 })],
    });
    const contra2 = makeVersion({
      id: "x2",
      details: { second: "2", first: "2" },
      prices: [makePrice({ lowCents: 20000, highCents: 20000 })],
    });
    expect(priceTag([contra1, contra2], "2026-12-25").dependsOn).toBe("Depends on first and second");
  });

  it("drops larger differing detail groups in dependsOn when a smaller pair differs in a subset", () => {
    const versions = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB", colour: "red" },
        prices: [makePrice({ lowCents: 10000, highCents: 10000 })],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB", colour: "red" },
        prices: [makePrice({ lowCents: 20000, highCents: 20000 })],
      }),
      makeVersion({
        id: "v3",
        details: { storage: "256 GB", colour: "blue" },
        prices: [makePrice({ lowCents: 20000, highCents: 20000 })],
      }),
    ];
    expect(priceTag(versions, "2026-12-25").dependsOn).toBe("Depends on storage");
  });

  it("shows the oldest checked date when multiple prices share a source link", () => {
    const versions = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB" },
        prices: [
          makePrice({
            sourceUrl: "https://example.com/shared",
            sourceName: "Shared Store",
            sourceCredit: "Credit S",
            pricedOn: "2026-12-25",
          }),
        ],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB" },
        prices: [
          makePrice({
            sourceUrl: "https://example.com/shared",
            sourceName: "Later Duplicate",
            pricedOn: "2026-05-01",
          }),
        ],
      }),
    ];

    expect(priceTag(versions, "2026-12-25").lines[0]).toMatchObject({
      age: "last known price",
      sources: [
        {
          name: "Shared Store",
          url: "https://example.com/shared",
          credit: "Credit S",
          checked: "May 1, 2026",
        },
      ],
    });
  });

  it("returns null dependsOn when versions only differ by missing conditions", () => {
    const partialUsed = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB" },
        prices: [
          makePrice({ condition: "new", lowCents: 99900, highCents: 99900 }),
          makePrice({ condition: "used", lowCents: 50000, highCents: 60000 }),
        ],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB" },
        prices: [makePrice({ condition: "new", lowCents: 99900, highCents: 99900 })],
      }),
    ];
    expect(priceTag(partialUsed, "2026-12-25").dependsOn).toBeNull();

    const disjointConditions = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB" },
        prices: [makePrice({ condition: "new", lowCents: 18000, highCents: 24000 })],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB" },
        prices: [makePrice({ condition: "used", lowCents: 12000, highCents: 15000 })],
      }),
    ];
    expect(priceTag(disjointConditions, "2026-12-25").dependsOn).toBeNull();
  });

  it("returns null dependsOn when prices round to the same shown amount", () => {
    const versions = [
      makeVersion({
        id: "v1",
        details: { storage: "128 GB" },
        prices: [makePrice({ lowCents: 129910, highCents: 129910 })],
      }),
      makeVersion({
        id: "v2",
        details: { storage: "256 GB" },
        prices: [makePrice({ lowCents: 129940, highCents: 129940 })],
      }),
    ];
    expect(priceTag(versions, "2026-12-25").dependsOn).toBeNull();
  });

  it("produces the same answer in America/New_York and Asia/Tokyo", () => {
    const script = `
      import { priceTag } from "./src/price/tag.ts";
      const versions = [
        {
          id: "v1",
          details: { storage: "128 GB" },
          prices: [{
            condition: "new",
            lowCents: 18000,
            highCents: 24000,
            basis: "retail",
            pricedOn: "2026-11-24",
            sourceUrl: "https://example.com/a",
            sourceName: "Store A",
            sourceCredit: null,
          }],
        },
        {
          id: "v2",
          details: { storage: "256 GB" },
          prices: [
            {
              condition: "new",
              lowCents: 28000,
              highCents: 32000,
              basis: "retail",
              pricedOn: "2026-12-20",
              sourceUrl: "https://example.com/c",
              sourceName: "Store C",
              sourceCredit: null,
            },
            {
              condition: "used",
              lowCents: 12000,
              highCents: 15000,
              basis: "listings",
              pricedOn: "2026-06-27",
              sourceUrl: "https://example.com/b",
              sourceName: "Store B",
              sourceCredit: "Credit B",
            },
          ],
        },
      ];
      console.log(JSON.stringify(priceTag(versions, "2026-12-25")));
    `;

    const ny = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, TZ: "America/New_York" },
      encoding: "utf8",
    });
    const tokyo = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, TZ: "Asia/Tokyo" },
      encoding: "utf8",
    });

    expect(ny).toBe(tokyo);
    expect(JSON.parse(ny)).toEqual({
      lines: [
        {
          condition: "new",
          amount: "$180 to $320",
          age: "31 days old",
          onlyFor: null,
          sources: [
            { name: "Store A", url: "https://example.com/a", credit: null, checked: "Nov 24, 2026" },
            { name: "Store C", url: "https://example.com/c", credit: null, checked: "Dec 20, 2026" },
          ],
        },
        {
          condition: "used",
          amount: "$120 to $150",
          age: "last known price",
          onlyFor: "Price is for 256 GB",
          sources: [
            { name: "Store B", url: "https://example.com/b", credit: "Credit B", checked: "Jun 27, 2026" },
          ],
        },
      ],
      dependsOn: "Depends on storage",
    });
  });
});
