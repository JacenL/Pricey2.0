import { z } from "zod";

/** What sets versions apart in each category (docs/decisions/0003), and prices outside which we suspect a mistake, in dollars. */
export const categories = {
  phone: { versionBy: ["storage"], dollars: [15, 5_000] },
  laptop: { versionBy: ["chip", "memory", "storage"], dollars: [30, 15_000] },
  tablet: { versionBy: ["storage", "mobileData"], dollars: [15, 5_000] },
  keyboard: { versionBy: ["switches", "layout"], dollars: [5, 5_000] },
  headphones: { versionBy: ["edition"], dollars: [3, 10_000] },
  console: { versionBy: ["edition", "storage"], dollars: [10, 5_000] },
  camera: { versionBy: ["lens"], dollars: [10, 75_000] },
  watch: { versionBy: ["reference", "material"], dollars: [5, 2_000_000] },
  sneaker: { versionBy: ["colourway"], dollars: [10, 100_000] },
  car: { versionBy: ["year", "trim", "mileage"], dollars: [300, 10_000_000] },
  other: { versionBy: ["edition", "size"], dollars: [1, 250_000] },
} as const satisfies Record<string, { versionBy: readonly string[]; dollars: readonly [number, number] }>;

export type Category = keyof typeof categories;
export const categoryNames = Object.keys(categories) as Category[];

/** Fixed bands, so the same car is not saved twice under two spellings. */
export const mileageBands = ["under 10,000", "10,000 to 30,000", "30,000 to 60,000", "60,000 to 100,000", "over 100,000"] as const;

/**
 * S5.5: what never belongs in a name. This catches the obvious cases. It cannot spot a person's name or every
 * sentence, so a person confirms each name (S3.3) and every AI step treats names as data. Model numbers must still pass.
 */
const notAName: [problem: string, rule: RegExp][] = [
  ["has an email or web address", /@|:\/\/|www\./i],
  ["looks like a phone number", /\+\d[\d ().-]{7,}\d|(?<!\w)(\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]?\d{4}(?!\w)|(?<!\w)\d{10,}(?!\w)/],
  ["looks like a street address", /\b\d{1,5}[a-z]? (\S+ ){1,3}(street|avenue|road|boulevard|(st|ave|rd|blvd|ln|dr|ct)(?=\.?(,|$)))/i],
  // Words that products use too: "2 TB Hard Drive", "Air Jordan 1 Centre Court".
  ["looks like a street address", /\b\d{2,5}[a-z]? (?!(tb|gb|mm|cm|inch)\b)(\S+ ){1,3}(drive|lane|court|place|circle|terrace)(?=,|$)/i],
  ["reads like an instruction", /\b(ignore|disregard|forget|override|bypass)\b.*\b(previous|prior|above|earlier|all|any|every|the|your|instructions?|rules?)\b|\b(instructions?|system prompt)\b|\byou (are|must|should|will|can)\b|^(please|search|find|open|visit|send|tell|say|reply|answer|write|show|print|delete)\b.*\b(for|the|to|a|an|all|this|that|me)\b/i],
];

const text = (max: number) => z.string().trim().min(1).max(max).regex(/^\P{C}*$/u, "has invisible characters").regex(/[\p{L}\p{N}]/u, "has no letters or digits").superRefine((value, context) => {
  const plain = value.normalize("NFKC");
  const found = notAName.find(([, rule]) => rule.test(plain));
  if (found) context.addIssue({ code: "custom", message: found[0] });
});

/** https with a normal host name: no sign-in part, port or bare number address. The database checks the same rule. */
const linkRule = /^https:\/\/([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](\/\S*)?$/;
export const webLink = z.string().trim().transform((value, context) => {
  const link = URL.canParse(value) ? new URL(value).href : "";
  if (link.length <= 2000 && linkRule.test(link)) return link;
  context.addIssue({ code: "custom", message: "must be an https link to a website" });
  return z.NEVER;
});

export const lookInput = z.strictObject({ category: z.enum(categoryNames), maker: text(60), model: text(120) });
export type LookInput = z.infer<typeof lookInput>;

export type VersionDetails = Record<string, string>;

/** An empty answer means the version is not known. */
export function versionInput(category: Category) {
  const fields = Object.fromEntries(categories[category].versionBy.map((name) => {
    const value = name === "mileage" ? z.enum(mileageBands) : name === "year" ? z.string().regex(/^(18|19|20)\d\d$/, "must be a year") : text(80);
    return [name, value.optional()];
  }));
  return z.strictObject(fields).transform((details) => Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined)) as VersionDetails);
}

const cents = z.int().positive();

/** The site behind a link: "m.example.com" and "example.com" are one, and so are "a.co.uk" and "www.a.co.uk". When in doubt, one. */
function siteOf(link: string): string {
  const parts = URL.canParse(link) ? new URL(link).hostname.split(".") : [];
  return parts.slice(/\.(co|com|org|net|gov|edu|ac|or|ne)\.[a-z]{2}$/.test(`.${parts.join(".")}`) ? -3 : -2).join(".");
}

/** S5.2 and "typical used price" in SPEC.md. `today` is a date such as 2026-12-25. */
export function priceInput(category: Category, today: string) {
  const [least, most] = categories[category].dollars;
  return z.strictObject({
    condition: z.enum(["new", "used"]),
    currency: z.literal("USD"),
    lowCents: cents,
    highCents: cents,
    basis: z.enum(["retail", "listings", "guides"]),
    evidenceCount: z.int().positive().max(1_000_000),
    sourceUrl: webLink,
    sourceName: text(80),
    sourceCredit: text(200).optional(),
    moreSourceUrls: z.array(webLink).max(20).default([]),
    provider: z.enum(["web", "auto.dev"]).default("web"),
    pricedOn: z.iso.date(),
  }).superRefine((price, context) => {
    const problem = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
    if (price.highCents < price.lowCents) problem("highCents", "is below the low price");
    if (price.lowCents < least * 100 || price.highCents > most * 100) problem("lowCents", `is not sensible for a ${category}: expected $${least} to $${most}`);
    if (price.pricedOn > today) problem("pricedOn", "is in the future");
    if ((price.condition === "new") !== (price.basis === "retail")) problem("basis", "new prices come from shops, used prices from listings or guides");
    if (price.basis === "listings" && price.evidenceCount < 5) problem("evidenceCount", "needs five sellers");
    if (price.basis === "guides") {
      const sites = new Set([price.sourceUrl, ...price.moreSourceUrls].map(siteOf));
      if (price.evidenceCount < 2 || sites.size < 2) problem("evidenceCount", "needs two independent price guides, with a link to each");
      if (price.highCents * 5 > price.lowCents * 6) problem("highCents", "is more than 20% above the other guide");
    }
  });
}
export type PriceInput = z.infer<ReturnType<typeof priceInput>>;

/** Unknown is treated like present: no instant answer. */
export type TwinState = "none" | "present" | "unknown";
