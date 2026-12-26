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
 * S5.5: what never belongs in a name. docs/decisions/0005 says what this promises and what it cannot see.
 * A street address is a house number, one to three words and a street word. Words that products use too
 * ("2 TB Hard Drive", "Air Jordan 1 Centre Court") count only at the end or before a flat number, after two digits or more.
 */
const addressEnd = String.raw`(?=\.?(?:,|$| (?:apt|apartment|unit|suite|ste|floor|flat)\b| ?#))`;
const notAName: [problem: string, rule: RegExp][] = [
  ["has an email or web address", /@|:\/\/|www\./i],
  ["looks like a phone number", /\+\d[\d ().-]{7,}\d|\d(?:[ ().-]*\d){9}|(?<!\w)\d{3}-\d{2}-\d{4}(?!\w)/],
  ["looks like a street address", /\b\d{1,5}[a-z]? (?:\S+ ){1,3}(?:street|avenue|road|boulevard)\b|\bp\.? ?o\.? box\b/i],
  ["looks like a street address", new RegExp(String.raw`\b\d{1,5}[a-z]? (?:\S+ ){1,3}(?:st|ave|rd|blvd|ln|dr|ct)${addressEnd}`, "i")],
  ["looks like a street address", new RegExp(String.raw`\b\d{2,5}[a-z]? (?!(?:tb|gb|mm|cm|inch)\b)(?:\S+ ){1,3}(?:drive|lane|court|place|circle|terrace|way|highway|parkway|square|alley)${addressEnd}`, "i")],
  ["reads like an instruction", /\b(ignore|disregard|forget|override|bypass)\b.*\b(previous|prior|above|earlier|all|any|every|the|your|instructions?|rules?)\b|\b(instructions?|system prompt)\b|\byou (are|must|should|will|can)\b|^(please|search|find|open|visit|send|tell|say|reply|answer|write|show|print|delete)\b.*\b(for|the|to|a|an|all|this|that|me)\b/i],
];

const text = (max: number) => z.string().trim().min(1).max(max).regex(/^\P{C}*$/u, "has invisible characters").regex(/[\p{L}\p{N}]/u, "has no letters or digits").superRefine((value, context) => {
  const plain = value.normalize("NFKC");
  const found = notAName.find(([, rule]) => rule.test(plain));
  if (found) context.addIssue({ code: "custom", message: found[0] });
});

// The shape of a catalogue name: a few words made of letters, digits and the marks products use.
// Pieces may have a decimal ("H2.0", "13.6-inch", "ID.4"); a word may be initials ("G.Skill", "A.P.C.").
const piece = String.raw`[\p{L}\p{M}\d]+(?:\.\d+[\p{L}\d]*)?`;
const word = new RegExp(String.raw`^(?:${piece}(?:[-/']${piece})*[+.!%-]?|(?:\p{Lu}\.)+\p{L}*|'\d{2}|[&/-])$`, "u");
const year = String.raw`(?:18|19|20)\d\d`;
/** Brackets hold words or years, never an area code. */
const bracket = new RegExp(String.raw`\(((?=[^()]*\p{L})[^()]+|${year}(?:-${year})?)\)`, "gu");

function isLabel(value: string, maxWords: number, maker = false): boolean {
  const plain = value.normalize("NFKC").replace(/[™®©]/g, "").replace(/[‐-―−]/g, "-").replace(/’/g, "'");
  const words = plain.replace(bracket, "$1").replace(/[,:](?= )/g, "").trim().split(/ +/);
  if (words.length > maxWords || !words.every((part) => word.test(part))) return false;
  // A number alone can be a model ("550", "910-005620"), but not a maker, and several numbers are neither.
  return /\p{L}/u.test(plain) || (!maker && words.length === 1);
}

const label = (max: number, words: number, maker = false) => text(max).refine((value) => isLabel(value, words, maker), "must be a short catalogue name");
const capacity = text(16).regex(/^[1-9]\d{0,3}(?:\.\d)? ?(?:MB|GB|TB)$/i, "must be a capacity with units");
/** Watch references with more digits than a phone number: "310.30.42.50.01.001" (Omega), "T137.407.11.041.00" (Tissot and others). */
const watchCode = /^(?:\d{3}(?:\.\d\d){4}\.\d{3}|[A-Z]\d{3}\.\d{3}\.\d\d\.\d{3}\.\d\d)$/;
const versionFields = {
  storage: capacity,
  memory: capacity,
  chip: label(60, 6),
  mobileData: z.enum(["Wi-Fi", "Wi-Fi + Cellular", "4G", "5G", "LTE"]),
  switches: label(60, 6),
  layout: z.enum(["ANSI", "ISO", "JIS", "QWERTY", "AZERTY", "QWERTZ", "Dvorak", "Colemak"]),
  edition: label(60, 6),
  lens: label(80, 12),
  reference: z.union([z.string().trim().regex(watchCode), text(32).regex(/^(?=.*\d)[a-z0-9]+(?:[-./][a-z0-9]+)*$/i, "must be a reference code")]),
  material: z.enum(["stainless steel", "steel", "titanium", "gold", "yellow gold", "white gold", "rose gold", "platinum", "silver", "aluminium", "aluminum", "ceramic", "carbon fibre", "carbon fiber", "resin", "plastic", "brass", "bronze", "two-tone"]),
  colourway: label(60, 8),
  year: z.string().regex(/^(18|19|20)\d\d$/, "must be a year"),
  trim: label(40, 6),
  mileage: z.enum(mileageBands),
  size: text(24).regex(/^(?:XXS|XS|S|M|L|XL|XXL|XXXL|[1-9]\d{0,3}(?:\.\d{1,2})?(?: x [1-9]\d{0,3}(?:\.\d{1,2})?){0,2}[ -]?(?:mm|cm|m|in|inch|inches|ft|ml|L|fl oz|oz|qt|gal|g|kg|lb))$/, "must be a clothing size or a measurement with units"),
};

/** https with a normal host name: no sign-in part, port or bare number address. The database checks the same rule. */
const linkRule = /^https:\/\/([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](\/\S*)?$/;
export const webLink = z.string().trim().transform((value, context) => {
  // URL repairs controls, backslashes, empty credentials and default ports; refuse
  // those before normalising Unicode hosts, spaces in paths and a missing slash.
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  const unrepaired = !!authority && !/[@:]/.test(authority) && !/[\p{C}\\]/u.test(value);
  const link = unrepaired && URL.canParse(value) ? new URL(value).href : "";
  if (link.length <= 2000 && linkRule.test(link)) return link;
  context.addIssue({ code: "custom", message: "must be an https link to a website" });
  return z.NEVER;
});

export const lookInput = z.strictObject({ category: z.enum(categoryNames), maker: label(60, 8, true), model: label(120, 16) });
export type LookInput = z.infer<typeof lookInput>;

export type VersionDetails = Record<string, string>;

/** An empty answer means the version is not known. */
export function versionInput(category: Category) {
  const fields = Object.fromEntries(categories[category].versionBy.map((name) => {
    const value = versionFields[name];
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
    pricedOn: z.iso.date().refine((date) => date >= "2000-01-01", "must be on or after 2000-01-01"),
  }).superRefine((price, context) => {
    const problem = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
    if (price.highCents < price.lowCents) problem("highCents", "is below the low price");
    if (price.lowCents < least * 100 || price.highCents > most * 100) problem("lowCents", `is not sensible for a ${category}: expected $${least} to $${most}`);
    if (price.pricedOn > today) problem("pricedOn", "is in the future");
    if (price.provider !== "auto.dev" && [price.sourceUrl, ...price.moreSourceUrls].some((url) => /^https:\/\/(?:[a-z0-9-]+\.)*auto\.dev(?:\/|$)/i.test(url))) {
      problem("provider", "Auto.dev sources must use the auto.dev provider");
    }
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
