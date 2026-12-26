import * as z from "zod/mini";
import type { Category } from "@/catalogue/types";
import type { Item, MatchAnswer, Version } from "@/match/types";
import type { Named } from "./state";

/** What each category is called on the screen. */
const words: Record<Category, string> = {
  phone: "Phone", laptop: "Laptop", tablet: "Tablet", keyboard: "Keyboard", headphones: "Headphones", console: "Game console",
  camera: "Camera", watch: "Watch", sneaker: "Sneaker", car: "Car", other: "Thing",
};

/** Names for the boxes, for VoiceOver and the keyboard. The second phone is "Phone 2". */
export function boxNames(things: Named[]): string[] {
  const used = new Map<string, number>();
  return things.map(({ category }) => {
    const word = words[category ?? "other"];
    const count = (used.get(word) ?? 0) + 1;
    used.set(word, count);
    return count === 1 ? word : `${word} ${count}`;
  });
}

const text = z.string().check(z.minLength(1));
const cents = z.int().check(z.positive());
const price = z.object({
  condition: z.enum(["new", "used"]),
  lowCents: cents,
  highCents: cents,
  basis: z.enum(["retail", "listings", "guides"]),
  pricedOn: z.iso.date(),
  // It becomes a link, so nothing but a web address.
  sourceUrl: z.url({ protocol: /^https$/ }),
  sourceName: text,
  sourceCredit: z.nullable(z.string()),
}).check(z.refine(({ lowCents, highCents }) => lowCents <= highCents));
const item = z.object({
  id: text,
  category: z.enum(Object.keys(words) as [Category, ...Category[]]),
  maker: text,
  model: text,
  versions: z.array(z.object({ id: text, details: z.record(z.string(), z.string()), prices: z.array(price) })).check(z.refine((versions) => versions.some(({ prices }) => prices.length > 0))),
});
const matchAnswer = z.discriminatedUnion("answer", [
  z.object({ answer: z.literal("known"), item }),
  z.object({ answer: z.literal("unsure"), choices: z.array(item).check(z.maxLength(3)) }),
]);

/** The server's answer, or null when it is not one. */
export function readAnswer(body: unknown): MatchAnswer | null {
  const { success, data } = matchAnswer.safeParse(body);
  return success ? data : null;
}

/** "Sony WH-1000XM5". A model that starts with its maker is not named twice. */
export const fullName = ({ maker, model }: Item) => (model.toLowerCase().startsWith(`${maker.toLowerCase()} `) ? model : `${maker} ${model}`);

/** The same order and words as the tag's (src/price/tag.ts), because the database does not keep an order. A test compares them. */
const order = ["year", "trim", "mileage", "reference", "material", "chip", "memory", "edition", "storage", "mobileData", "switches", "layout", "lens", "colourway", "size"];
const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);

/** "256 GB", or "2022, LX, under 10,000". */
export function versionName({ details }: Pick<Version, "details">): string {
  const keys = Object.keys(details).sort((a, b) => rank(a) - rank(b));
  return keys.length ? keys.map((key) => details[key]).join(", ") : "the basic version";
}

/** Whether people can say which version theirs is (S3.6). */
export const hasVersions = ({ versions }: Item) => versions.length > 1 || versions.some(({ details }) => Object.keys(details).length > 0);

/** With one version there is no range, but the price is still only for that one. */
export const onlyVersion = ({ versions }: Item) => (versions.length === 1 && Object.keys(versions[0]!.details).length > 0 ? `Price is for ${versionName(versions[0]!)}` : null);
