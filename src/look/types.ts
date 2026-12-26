import { z } from "zod";
import type { LookInput } from "@/catalogue/types";
import { matchRequest, type Item } from "@/match/types";

export const lookRequest = matchRequest.extend({
  request: z.uuid().toLowerCase(),
  picture: z.base64().min(4).max(4 * Math.ceil(400_000 / 3)),
});
export type LookRequest = z.infer<typeof lookRequest>;
export type LookAnswer =
  | { answer: "known"; item: Item; copySign: string | null }
  | { answer: "new"; name: LookInput; copySign: string | null }
  | { answer: "unsure"; choices: Item[] }
  | { answer: "busy" | "paused" | "phone limit" | "failed" | "lost"; choices: Item[] };
