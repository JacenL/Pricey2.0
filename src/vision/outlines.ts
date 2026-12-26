import { alike, categoryOf, isSurface } from "./kinds";
import { cover, holds, middle, overlap, type Box } from "./things";

/** Something that is followed, as it was in the last look. `now` is how sure the look was, and 0 when it is missing. */
export type Followed = { id: number; kind: number; now: number; box: Box };

/** So many get an outline at once. Everything else can still be tapped. */
export const OUTLINES = 3;
/**
 * A new outline needs a thing that was seen in this many of the last looks, and was this sure on average. What someone
 * points at needs less. Without an average, a dark floor gets outlines too.
 */
export const LOOKS = 3;
export const POINTED = { seen: 2, sure: 0.42 };
export const BESIDE = { seen: LOOKS, sure: 0.6 };
/** Nearer to the edge than this, the picture probably cuts the thing off. */
const EDGE = 0.015;
const area = (box: Box) => box.w * box.h;

const edges = ({ x, y, w, h }: Box) => [x < EDGE, y < EDGE, x + w > 1 - EDGE, y + h > 1 - EDGE].filter(Boolean).length;
const CENTER = { x: 0.5, y: 0.5 };

/** What a table, a shelf or a floor holds is meant, not they. And of what the picture cuts off, only what someone points at. */
const mayStandOut = ({ kind, box }: Followed) => !isSurface(kind) && (!edges(box) || holds(box, CENTER));

/** An answer about the whole picture says little about what is in the middle of it. */
const needs = (box: Box) => (holds(box, CENTER) && edges(box) < 4 ? POINTED : BESIDE);

/** One of the two is on the other, or they are one thing seen twice. Then only one gets an outline. */
const isNested = (a: Box, b: Box) => cover(a, b) >= 0.8 || cover(b, a) >= 0.8;

/**
 * Which things get an outline on the live picture. The model names nearly everything it sees, also things nobody asks
 * about and things that are there for one look only. An outline is for what people most likely mean, and it stays calm.
 * This never decides what a tap finds.
 */
export function startOutlines() {
  let last = new Map<number, number[]>();
  let drawn = new Set<number>();

  /** People hold the phone so that what they mean is large and near the middle. What we have a category for comes first. */
  function worth(one: Followed): number {
    const at = middle(one.box);
    const away = Math.min(1, Math.hypot(at.x - CENTER.x, at.y - CENTER.y) / 0.7);
    const known = (categoryOf(one.kind) ?? "other") !== "other";
    return one.now + (known ? 0.3 : 0) + 0.5 * (1 - away) + 0.3 * Math.min(1, Math.sqrt(area(one.box)) / 0.5) + (drawn.has(one.id) ? 0.3 : 0);
  }

  return {
    /** `once` for a photo: there is only one look at it. */
    choose(followed: Followed[], once = false): Set<number> {
      last = new Map(followed.map(({ id, now }) => [id, [...(last.get(id) ?? []), now].slice(-LOOKS)]));
      const steady = ({ id, now, box }: Followed) => {
        if (drawn.has(id)) return true;
        const { seen, sure } = needs(box);
        const looks = once ? [now] : last.get(id)!.filter((one) => one > 0);
        return now > 0 && looks.length >= (once ? 1 : seen) && looks.reduce((sum, one) => sum + one, 0) / looks.length >= sure;
      };
      const may = followed.filter((one) => mayStandOut(one) && steady(one)).sort((a, b) => worth(b) - worth(a));
      const chosen: Followed[] = [];
      for (const one of may) {
        if (chosen.length < OUTLINES && !chosen.some((other) => isNested(other.box, one.box) || (alike(other.kind, one.kind) && overlap(other.box, one.box) >= 0.5))) chosen.push(one);
      }
      drawn = new Set(chosen.map(({ id }) => id));
      return drawn;
    },
  };
}
