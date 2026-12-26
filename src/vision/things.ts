import type { Category } from "@/catalogue/types";
import { alike, canBeHeld, categoryOf, isBig, isNever, isPortable, PERSON } from "./kinds";
import type { ModelBox } from "./numbers";

/** Left, top, width and height as shares of the picture, 0 to 1. */
export type Box = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };
/** `category` is null when the kind is not known. */
export type Thing = { id: number; category: Category | null; box: Box };

/** One answer of the box model, with its best thing and its best person, animal or paper. Scores above 0 mean more than 50% sure. */
export type Row = { box: ModelBox; thing: Guess; never: Guess };
type Guess = { kind: number; score: number };
/** Something in the picture. `doubt` means it may as well be a person, an animal or a paper. */
export type Seen = { kind: number; sure: number; box: Box; doubt: boolean };

/** Below this, the model may be seeing things. In 0002 a box counted as found from here. */
export const SEEN = 0.3;
/** A new box needs this much. It then stays down to SEEN, so it does not flicker. */
export const SHOW = 0.4;
/** From here on we believe the kind. */
export const KNOWN = 0.5;
/** Something is there, but too faint to say what. */
export const FAINT = 0.15;

export const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 };
const area = (box: Box) => box.w * box.h;
export const holds = (box: Box, at: Point) => at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h;
export const middle = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** The part of a box that is in the picture. */
export function clip(box: Box): Box {
  const [x, y] = [Math.min(1, Math.max(0, box.x)), Math.min(1, Math.max(0, box.y))];
  return { x, y, w: Math.max(0, Math.min(1, box.x + box.w) - x), h: Math.max(0, Math.min(1, box.y + box.h) - y) };
}
/** `share` of the width is added on the left and on the right, and the same for the height. */
export const grow = ({ x, y, w, h }: Box, share: number): Box => ({ x: x - w * share, y: y - h * share, w: w * (1 + 2 * share), h: h * (1 + 2 * share) });

/** 0 for boxes that do not touch, 1 for the same box. */
export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (area(a) + area(b) - w * h);
}

/** Share of `inner` covered by `outer`, 0 to 1. */
export function cover(outer: Box, inner: Box): number {
  const w = Math.min(outer.x + outer.w, inner.x + inner.w) - Math.max(outer.x, inner.x);
  const h = Math.min(outer.y + outer.h, inner.y + inner.h) - Math.max(outer.y, inner.y);
  const size = inner.w * inner.h;
  return w <= 0 || h <= 0 || size <= 0 ? 0 : (w * h) / size;
}

const hasScreen = (kind: number) => {
  const category = categoryOf(kind);
  return category === "phone" || category === "tablet" || category === "laptop" || category === "camera";
};

/** Whether a held thing beats the smallest person box under the finger. Both boxes must be in the same coordinates. */
function fitsPerson(kind: number, box: Box, person?: Box): boolean {
  if (!canBeHeld(kind)) return false;
  if (!person) return true;
  return area(box) <= area(person) * 2 || (hasScreen(kind) && cover(box, person) >= 0.65);
}

/** One thing seen twice. A phone can fill the hand that holds it, so a person and what they hold are two things in one place. */
export function samePlace(a: Pick<Seen, "kind" | "box">, b: Pick<Seen, "kind" | "box">): boolean {
  const held = (a.kind === PERSON && canBeHeld(b.kind)) || (b.kind === PERSON && canBeHeld(a.kind));
  return !held && overlap(a.box, b.box) >= (alike(a.kind, b.kind) ? 0.5 : 0.65);
}

/** The model's numbers, one row for each possible box, surest first. */
export function readRows(scores: ArrayLike<number>, places: ArrayLike<number>, rows: number, kinds: number): Row[] {
  const found: Row[] = [];
  for (let row = 0; row < rows; row++) {
    const thing = { kind: 0, score: -Infinity };
    const never = { kind: 0, score: -Infinity };
    let broken = false;
    for (let kind = 0; kind < kinds; kind++) {
      const score = scores[row * kinds + kind]!;
      const best = isNever(kind) ? never : thing;
      if (score > best.score) [best.kind, best.score] = [kind, score];
      else if (Number.isNaN(score)) broken = true;
    }
    const at = row * 4;
    found.push({ thing, never, box: [broken ? NaN : Math.max(thing.score, never.score), places[at]!, places[at + 1]!, places[at + 2]!, places[at + 3]!] });
  }
  return found.sort((a, b) => b.box[0] - a.box[0]);
}

const share = (score: number) => 1 / (1 + Math.exp(-score));

/** Surest first. Things that are equally sure get a fixed order too, so the order of the model's answers never matters. */
export const inOrder = (a: Seen, b: Seen) => b.sure - a.sure || a.kind - b.kind || a.box.x - b.box.x || a.box.y - b.box.y || a.box.w - b.box.w || a.box.h - b.box.h || Number(a.doubt) - Number(b.doubt);

/**
 * Everything in the picture that is at least `least` sure, surest first. People, animals and papers are collected
 * from every row first, also where they are only the second guess, and nothing hides them: not something surer in
 * almost the same place, and not each other. Only exact copies go. All other things are kept once each, and doubted there.
 */
export function settle(rows: Row[], least = SEEN): Seen[] {
  const never: Seen[] = [];
  const rest: Seen[] = [];
  for (const { box: [, x, y, w, h], ...row } of rows) {
    const box = clip({ x: x - w / 2, y: y - h / 2, w, h });
    if (area(box) === 0) continue;
    const [thing, other] = [share(row.thing.score), share(row.never.score)];
    if (other >= SEEN) never.push({ kind: row.never.kind, sure: other, box, doubt: false });
    const next: Seen = row.never.score >= row.thing.score ? { kind: row.never.kind, sure: other, box, doubt: false } : { kind: row.thing.kind, sure: thing, box, doubt: other >= SEEN };
    if (next.sure >= least && !(isNever(next.kind) && other >= SEEN)) rest.push(next);
  }
  const kept = never.sort(inOrder).filter((one, i, all) => all.findIndex((other) => inOrder({ ...other, sure: one.sure }, one) === 0) === i);
  for (const next of rest.sort(inOrder)) {
    const twins = kept.filter((other) => samePlace(other, next));
    if (twins.some((twin) => !isNever(twin.kind))) continue;
    // It stays next to a person, an animal or a paper, but it may be the same thing.
    kept.push(twins.length && !isNever(next.kind) ? { ...next, doubt: true } : next);
  }
  return kept.sort(inOrder);
}

export const isClear = ({ sure }: Seen) => sure >= SEEN;
/** Sure enough to get a box of its own. */
export const isShown = ({ sure, doubt }: Seen) => sure >= SHOW && !doubt;
/** The people, animals and papers under the finger. A faint one counts only when nothing there is surer. */
function neversAt(seen: Seen[], at: Point): Seen[] {
  const here = seen.filter(({ box }) => holds(box, at));
  const surest = Math.max(...here.filter(({ kind }) => !isNever(kind)).map(({ sure }) => sure));
  return here.filter((one) => isNever(one.kind) && (isClear(one) || one.sure >= surest));
}
/** Up to this many times as large counts as about as large. */
const ALIKE = 1.5;
/**
 * What may win a tap on these people, animals and papers: something clearly there that people hold or wear. On an animal
 * or a paper it must also be clearly smaller, such as a collar. Anything as large is beside or behind it.
 */
const mayWin = (one: Seen, nevers: Seen[]) => isShown(one) && isPortable(one.kind) && nevers.every(({ kind, box }) => kind === PERSON || area(one.box) * ALIKE < area(box));

/** Two things are equally near when the finger is this much nearer to one middle than to the other, or less, in boxes. */
const TIE = 0.1;

/**
 * What is under the finger: the smallest box there, or of boxes about as small, the one whose middle is nearest.
 * What a person holds or wears comes before the person, and anything on a bed or a desk before the bed or the desk.
 * `tied` has all that are about as small and nearly as near, when that is more than one. Two animals are no tie: both give nothing.
 */
function pick(seen: Seen[], at: Point): { best?: Seen; tied: Seen[] } {
  const nevers = neversAt(seen, at);
  const here = seen.filter((one) => holds(one.box, at) && (!nevers.length || isNever(one.kind) || mayWin(one, nevers)));
  const clear = here.filter(isShown);
  const smallestPerson = here.filter(({ kind }) => kind === PERSON).sort((a, b) => area(a.box) - area(b.box))[0]?.box;
  const fits = (one: Seen) => fitsPerson(one.kind, one.box, smallestPerson);
  const held = clear.some(fits);
  // On it, or clearly smaller than it. A bottle beside a chair, both about as large, says nothing about the chair.
  const isUnder = (big: Seen) => isBig(big.kind) && clear.some(({ kind, box }) => !isNever(kind) && !isBig(kind) && (area(box) * ALIKE < area(big.box) || cover(big.box, box) >= 0.65));
  const left = here.filter((one) => !(held && one.kind === PERSON) && !isUnder(one) && !(smallestPerson && canBeHeld(one.kind) && !fits(one)));
  const smallest = Math.min(...left.map(({ box }) => area(box)));
  const away = ({ box }: Seen) => Math.hypot((at.x - middle(box).x) / box.w, (at.y - middle(box).y) / box.h);
  const small = left.filter(({ box }) => area(box) <= smallest * ALIKE).sort((a, b) => away(a) - away(b) || Number(isNever(b.kind)) - Number(isNever(a.kind)) || inOrder(a, b));
  const near = small.filter((one) => away(one) - away(small[0]!) < TIE);
  return { best: small[0], tied: near.length > 1 && !near.every(({ kind }) => isNever(kind)) ? near : [] };
}
export const under = (seen: Seen[], at: Point) => pick(seen, at).best;

/** A square around the tap, half as wide as the picture's shorter side, kept inside the picture. */
export function around(at: Point, width: number, height: number): Box {
  const side = Math.min(width, height) / 2;
  const [w, h] = [side / width, side / height];
  const fit = (middle: number, size: number) => Math.min(1 - size, Math.max(0, middle - size / 2));
  return { x: fit(at.x, w), y: fit(at.y, h), w, h };
}

/** How far beside a box a finger may land, as a share of the closer look. */
const SLACK = 0.05;
/** A box that ends where the closer look ends is probably only a part of the thing. */
function cut({ box }: Seen, look: Box): boolean {
  const near = 0.01;
  return (box.x < near && look.x > near) || (box.y < near && look.y > near) ||
    (box.x + box.w > 1 - near && look.x + look.w < 1 - near) || (box.y + box.h > 1 - near && look.y + look.h < 1 - near);
}

/** Something is there, but we cannot tell what. An empty wall also gives faint answers, about the whole picture. */
function hintAt(seen: Seen[], at: Point, look: Box): boolean {
  const faint = under(seen.filter((one) => !isClear(one)), at);
  return !!faint && !isNever(faint.kind) && !isBig(faint.kind) && !cut(faint, look) && area(faint.box) < 0.8;
}

/** Whether the first look settles the tap. If not, `decide` needs a closer look around it. */
export function needsCloserLook(seen: Seen[], at: Point): boolean {
  const { best: hit, tied } = pick(seen.filter(isClear), at);
  return !hit || tied.length > 0 || hit.kind === PERSON || isBig(hit.kind) || (!isNever(hit.kind) && !isShown(hit));
}

/**
 * Which thing was tapped. `seen` is what the whole picture has, and `closer` is what a closer look at the area
 * `look` has, with places as shares of that area. Both with faint things included.
 */
export function decide(seen: Seen[], at: Point, look?: Box, closer: Seen[] = []): Seen | "closer" | "nothing" {
  const { best: hit, tied } = pick(seen.filter(isClear), at);
  if (!look) return tied.length ? "closer" : hit && !isNever(hit.kind) ? hit : "nothing";
  const spot = { x: (at.x - look.x) / look.w, y: (at.y - look.y) / look.h };
  const inWhole = (one: Seen): Seen => ({ ...one, box: { x: look.x + one.box.x * look.w, y: look.y + one.box.y * look.h, w: one.box.w * look.w, h: one.box.h * look.h } });
  const clear = closer.filter(isClear);
  const { best: found, tied: unclear } = pick(clear, spot);
  const nevers = [...neversAt(seen, at), ...neversAt(closer, spot).map(inWhole)];
  const never = nevers.length > 0;
  const wins = (one: Seen) => !never || mayWin(inWhole(one), nevers); // the closer look's things, against both looks
  const hint = hintAt(closer, spot, look) || hintAt(seen, at, WHOLE);

  if (tied.length) {
    // Seeing only one of them now settles nothing. Something clearly smaller on top of them does.
    if (!found || isNever(found.kind)) return found ? "nothing" : "closer";
    const top = inWhole(found);
    const smaller = tied.every((one) => area(top.box) * ALIKE < area(one.box));
    const again = pick([...tied, top], at);
    return smaller && !unclear.length && !cut(found, look) && wins(found) && again.best === top && !again.tied.length ? top : "closer";
  }
  if (hit?.kind === PERSON) {
    // Only something they clearly hold or wear.
    const smallestPerson = seen.filter((one) => isClear(one) && one.kind === PERSON && holds(one.box, at)).sort((a, b) => area(a.box) - area(b.box))[0]?.box;
    const theirs = (one: Seen) => fitsPerson(one.kind, inWhole(one).box, smallestPerson) && one.sure >= KNOWN && wins(one) && !cut(one, look);
    if (unclear.length) return unclear.some(theirs) ? "closer" : "nothing";
    return found && theirs(found) ? inWhole(found) : "nothing";
  }
  // Parts of the big thing itself are no tie: all are big, and one is called what the first look called it.
  if (unclear.length && !(hit && isBig(hit.kind) && unclear.every(({ kind }) => isBig(kind)) && unclear.some(({ kind }) => alike(kind, hit.kind)))) return "closer";
  if (hit) {
    // Something small on or in front of something big. When we cannot tell what, the big thing is not sent without asking.
    const unsure = { ...hit, doubt: true };
    if (found && !isNever(found.kind) && !isBig(found.kind) && !cut(found, look) && wins(found)) return inWhole(found);
    // The closer look shows a person, an animal or a paper there, and nothing they hold.
    if (never) return "nothing";
    if (!found) return hint ? unsure : hit;
    if (isBig(found.kind)) return hit;
    // Only a part of something small is in the closer look, so nobody can tell which of the two was meant.
    return cut(found, look) ? "closer" : unsure;
  }
  if (found) return isNever(found.kind) ? "nothing" : cut(found, look) ? "closer" : wins(found) ? inWhole(found) : "nothing";
  const beside = clear.filter((one) => !isNever(one.kind) && !cut(one, look) && wins(one) &&
    holds({ x: one.box.x - SLACK, y: one.box.y - SLACK, w: one.box.w + 2 * SLACK, h: one.box.h + 2 * SLACK }, spot));
  if (beside.length) return beside.length === 1 ? inWhole(beside[0]!) : "closer";
  return hint ? "closer" : "nothing";
}

/** The category of something, if we believe it. */
export const believed = ({ kind, sure, doubt }: Omit<Seen, "box">): Category | null => (sure >= KNOWN && !doubt ? categoryOf(kind) : null);

/** A little room around the box, so nothing at its edge is lost. */
export const withRoom = (box: Box) => clip(grow(box, 0.1));

/** The same part in pixels: whole ones, at least one, and never outside the picture. */
export function inPixels(part: Box, { width, height }: { width: number; height: number }): Box {
  // A hair of room, so an edge that already stands on a whole pixel stays there.
  const down = (share: number, size: number) => Math.min(size - 1, Math.floor(share * size + 1e-6));
  const up = (share: number, size: number) => Math.min(size, Math.ceil(share * size - 1e-6));
  const [x, y] = [down(part.x, width), down(part.y, height)];
  return { x, y, w: Math.max(1, up(part.x + part.w, width) - x), h: Math.max(1, up(part.y + part.h, height) - y) };
}

/** The part as the models really get it, on whole pixels. Places in their answer are shares of this. */
export function onPixels(part: Box, size: { width: number; height: number }): Box {
  const { x, y, w, h } = inPixels(part, size);
  return { x: x / size.width, y: y / size.height, w: w / size.width, h: h / size.height };
}
