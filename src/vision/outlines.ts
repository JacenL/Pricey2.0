import { alike, categoryOf, isSurface } from "./kinds";
import { cover, holds, middle, overlap, type Box, type Point } from "./things";

/** Something that is followed, as it was in the last look. `now` is how sure the look was, and 0 when it is missing. */
export type Followed = { id: number; kind: number; now: number; box: Box };

/** So many get an outline at once. Everything else can still be tapped. */
export const OUTLINES = 4;
/**
 * A new outline needs a thing that was seen in this many of the last looks, and was this sure on average. What someone
 * points at needs less. Without an average, a dark floor gets outlines too.
 */
export const LOOKS = 3;
export const POINTED = { seen: 2, sure: 0.42 };
export const BESIDE = { seen: LOOKS, sure: 0.5 };
/** What the edge cuts off, or what is far away. */
export const PARTLY = { seen: LOOKS, sure: 0.65 };
/** Nearer to the edge than this, the picture probably cuts the thing off. */
const EDGE = 0.015;
/** Less of the picture than this is far away. Specks on a dark floor are that small too. */
const SMALL = 0.008;
/** A thing that moves further than this from one look to the next is on its way through. A line that starts then is drawn beside it. */
export const CALM = 0.07;
const area = (box: Box) => box.w * box.h;

const edges = ({ x, y, w, h }: Box) => [x < EDGE, y < EDGE, x + w > 1 - EDGE, y + h > 1 - EDGE].filter(Boolean).length;
const CENTER = { x: 0.5, y: 0.5 };

const isKnown = ({ kind }: Followed) => (categoryOf(kind) ?? "other") !== "other";

/**
 * One answer for a desk with everything on it. Two screens with a keyboard are a huge laptop to the model. A real one has a
 * screen and keys of its own, but it does not reach past two edges with a tablet in it.
 */
function isGroup(one: Followed, all: Followed[]): boolean {
  const parts = all.filter((other) => other !== one && !isSurface(other.kind) && area(other.box) < area(one.box) / 2 && cover(one.box, other.box) >= 0.8);
  if (!isKnown(one)) return parts.length >= 2;
  return edges(one.box) >= 2 && parts.some((part) => isKnown(part) && !alike(part.kind, one.kind) && categoryOf(part.kind) !== "keyboard");
}

/**
 * What a table, a shelf or a floor holds is meant, not they. What two edges cut off, and papers and signs, only count
 * when someone points at them. And what fills the picture is one thing only when we know what it is.
 */
function mayStandOut(one: Followed, all: Followed[]): boolean {
  const cut = edges(one.box);
  if (isSurface(one.kind) || isGroup(one, all) || (cut > 2 && !isKnown(one))) return false;
  return holds(one.box, CENTER) || (cut < 2 && categoryOf(one.kind) !== null);
}

/** An answer about the whole picture says little about what is in the middle of it. */
function needs(box: Box) {
  if (holds(box, CENTER) && edges(box) < 4) return POINTED;
  return edges(box) || area(box) < SMALL ? PARTLY : BESIDE;
}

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
  let places = new Map<number, Point>();

  /** People hold the phone so that what they mean is large and near the middle. What we have a category for comes first. */
  function worth(one: Followed): number {
    const at = middle(one.box);
    const away = Math.min(1, Math.hypot(at.x - CENTER.x, at.y - CENTER.y) / 0.7);
    return one.now + (isKnown(one) ? 0.3 : 0) + 0.5 * (1 - away) + 0.3 * Math.min(1, Math.sqrt(area(one.box)) / 0.5) + (drawn.has(one.id) ? 0.3 : 0);
  }

  return {
    /** `once` for a photo: there is only one look at it. */
    choose(followed: Followed[], once = false): Set<number> {
      last = new Map(followed.map(({ id, now }) => [id, [...(last.get(id) ?? []), now].slice(-LOOKS)]));
      // One missed look is a blink. After two, or when everything is gone at once, people have turned the phone away.
      const had = followed.filter(({ id }) => drawn.has(id));
      const away = had.length > 1 && had.every(({ now }) => now === 0);
      for (const { id } of had) if (away || last.get(id)!.slice(-2).every((now) => now === 0)) drawn.delete(id);
      const before = places;
      places = new Map(followed.map(({ id, box }) => [id, middle(box)]));
      const steady = ({ id, now, box }: Followed) => {
        if (drawn.has(id)) return true;
        const [from, to] = [before.get(id), middle(box)];
        if (from && Math.hypot(to.x - from.x, to.y - from.y) > CALM) return false;
        const { seen, sure } = needs(box);
        const looks = once ? [now] : last.get(id)!.filter((one) => one > 0);
        return now > 0 && looks.length >= (once ? 1 : seen) && looks.reduce((sum, one) => sum + one, 0) / looks.length >= sure;
      };
      const may = followed.filter((one) => mayStandOut(one, followed) && steady(one)).sort((a, b) => worth(b) - worth(a));
      const chosen: Followed[] = [];
      for (const one of may) {
        if (chosen.length < OUTLINES && !chosen.some((other) => isNested(other.box, one.box) || (alike(other.kind, one.kind) && overlap(other.box, one.box) >= 0.5))) chosen.push(one);
      }
      drawn = new Set(chosen.map(({ id }) => id));
      return drawn;
    },
  };
}
