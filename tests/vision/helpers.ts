import { isNever, kinds } from "@/vision/kinds";
import type { Box, Row, Seen } from "@/vision/things";

export type KindName = (typeof kinds)[number];
export const kindOf = (name: KindName) => kinds.indexOf(name);
/** A box given by its middle, as the model does. */
export const boxAt = (x: number, y: number, w = 0.2, h = w): Box => ({ x: x - w / 2, y: y - h / 2, w, h });
export const seen = (name: KindName, box: Box, sure = 0.9, doubt = false): Seen => ({ kind: kindOf(name), sure, box, doubt });

const score = (sure: number) => Math.log(sure / (1 - sure));
/** One answer of the model. `also` is what else it thinks the same box may be. */
export function row(name: KindName, box: Box, sure = 0.9, also?: [name: KindName, sure: number]): Row {
  const guess = { kind: kindOf(name), score: score(sure) };
  const other = also ? { kind: kindOf(also[0]), score: score(also[1]) } : { kind: isNever(guess.kind) ? 0 : kindOf("Person"), score: -9 };
  const [thing, never] = isNever(guess.kind) ? [other, guess] : [guess, other];
  return { thing, never, box: [Math.max(guess.score, other.score), box.x + box.w / 2, box.y + box.h / 2, box.w, box.h] };
}
