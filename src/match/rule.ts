import type { TwinState } from "@/catalogue/types";
import type { Item, MatchAnswer } from "./types";

/** `photo` is how alike the pictures are, from -1 to 1. `score` adds how well the name fits. Best score first. */
export type Candidate = { item: Item; twins: TwinState; photo: number; score: number };

/**
 * First values from public photos (docs/decisions/0006-matching.md). To be tuned on the practice set.
 * photo: the best look must be this close on its photo alone, so a fitting name never makes up for a poor photo.
 * lead: it must be this far ahead of the next look. choice: anything less alike is not worth showing.
 * ahead: its photo must be this far above every other look's best photo.
 */
export const limits = { photo: 0.77, lead: 0.1, ahead: 0.03, choice: 0.65 };

/** Values are compared as if rounded to three digits. The database adds up 512 small numbers and can be off in the fifth. */
const HALF = 0.0005;
export const leastChoice = limits.choice - HALF;
const reaches = (value: number, limit: number) => value >= limit - HALF;

/**
 * The phone answers alone only when the best look is close, clearly ahead on score and photo, and certainly has no near twin.
 * Give it the two best by score, the two best by photo, and at least the three best that can be a choice.
 */
export function decide(candidates: Candidate[]): MatchAnswer {
  const [best, next] = candidates;
  const otherPhoto = candidates.slice(1).reduce((max, { photo }) => Math.max(max, photo), -Infinity);
  if (best && best.twins === "none" && reaches(best.photo, limits.photo) && reaches(best.score - (next?.score ?? -Infinity), limits.lead) && reaches(best.photo - otherPhoto, limits.ahead)) return { answer: "known", item: best.item };
  return { answer: "unsure", choices: candidates.filter(({ photo }) => photo >= leastChoice).slice(0, 3).map(({ item }) => item) };
}
