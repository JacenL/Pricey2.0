import { z } from "zod";
import { fingerprintWorks } from "@/catalogue/fingerprint";
import type { Category, VersionDetails } from "@/catalogue/types";

/** What the phone sends for a tap: numbers only, never a picture. Shared by the page and the server. */
export const matchRequest = z.strictObject({
  /** The model files that made the fingerprint. Another model's numbers mean something else (S5.6). */
  model: z.literal("models-1"),
  fingerprint: z.array(z.number().min(-1e4).max(1e4)).length(512).refine((numbers) => fingerprintWorks(numbers, 512), "is empty"),
});
export type MatchRequest = z.infer<typeof matchRequest>;

export type Price = {
  condition: "new" | "used";
  lowCents: number;
  highCents: number;
  basis: "retail" | "listings" | "guides";
  pricedOn: string;
  sourceUrl: string;
  sourceName: string;
  sourceCredit: string | null;
};
/** A version without prices is one we know of but have no price for (S3.6). */
export type Version = { id: string; details: VersionDetails; prices: Price[] };
export type Item = { id: string; category: Category; maker: string; model: string; versions: Version[] };

/** One sure answer, or none. The choices are for when no closer look is possible (S3.5). They are guesses: always offer "none of these". */
export type MatchAnswer = { answer: "known"; item: Item } | { answer: "unsure"; choices: Item[] };
