import type { Category } from "@/catalogue/types";
import { alike, canBeHeld, categoryOf, isBig, isNever, isPortable, PERSON } from "./kinds";
import type { ModelBox } from "./numbers";

/** Left, top, width and height as shares of the picture, 0 to 1. */
export type Box = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };
/** `category` is null when the kind is not known. */
export type Thing = { id: number; category: Category | null; box: Box };

/** One answer of the box model, with its best thing, its best thing of another category than that, and its best person, animal or paper. Scores above 0 mean more than 50% sure. */
/** `behind` is the surest animal or paper in an answer that is a person first. A person may hold what is there, so they do not hide it as an animal does. */
export type Row = { box: ModelBox; thing: Guess; rival?: Guess; never: Guess; behind?: Guess };
type Guess = { kind: number; score: number };
/**
 * Something in the picture. `doubt` means it may as well be a person, an animal or a paper. Merging never forgets:
 * `also` has the other answers for the same thing, and `rival` is how sure the surest answer of another category in its place is.
 */
export type Seen = { kind: number; sure: number; box: Box; doubt: boolean; also?: Seen[]; rival?: number };

/** Below this, the model may be seeing things. In 0002 a box counted as found from here. */
export const SEEN = 0.3;
/** A new box needs this much. It then stays down to SEEN, so it does not flicker. */
export const SHOW = 0.4;
/** From here on we believe the kind. */
export const KNOWN = 0.5;
/** Something is there, but too faint to say what. */
export const FAINT = 0.15;
/** From here on a person, an animal or a paper is too close to SEEN to send anything else that is there. */
const ALMOST = 0.25;

export const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 };
const area = (box: Box) => box.w * box.h;
export const holds = (box: Box, at: Point) => at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h;
export const middle = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** What two boxes have in common. */
function shared(a: Box, b: Box): Box {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
/** The part of a box that is in the picture. */
export const clip = (box: Box) => shared(box, WHOLE);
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

/** Whether it goes with a person of this size, who holds it or is on its screen. */
const fitsPerson = ({ kind, box }: Seen, person: Box) => area(box) <= area(person) * 2 || (hasScreen(kind) && cover(box, person) >= 0.65);

/**
 * Two answers with this much overlap are one thing. Below it they are two, and a finger as near to both means neither.
 * Nothing divides them cleanly. On 1,700 photos from the web, 60% of the doubles of one thing overlapped more than this, and
 * 65% of the neighbours less.
 */
export const ONE = 0.7;
/** Another category that is this sure, compared with the best one, is about as sure. Then the kind is not known. */
export const ABOUT = 0.7;
const isHolding = (a: Pick<Seen, "kind">, b: Pick<Seen, "kind">) => (a.kind === PERSON && canBeHeld(b.kind)) || (b.kind === PERSON && canBeHeld(a.kind));

/** One thing seen twice, or two things so close that they get one box. A phone can fill the hand that holds it, so a person and what they hold are two things in one place. */
export function samePlace(a: Pick<Seen, "kind" | "box">, b: Pick<Seen, "kind" | "box">): boolean {
  return !isHolding(a, b) && overlap(a.box, b.box) >= (alike(a.kind, b.kind) ? 0.5 : 0.65);
}

/** Two answers with the very same box, also when one is a person who could hold the other. Nobody can tell then which of the two it is. */
const isOneBox = (a: Pick<Seen, "box">, b: Pick<Seen, "box">) => overlap(a.box, b.box) > 0.99;

const share = (score: number) => 1 / (1 + Math.exp(-score));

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
    // Mostly the model says two kinds in one answer, not in two.
    const rival = { kind: 0, score: -Infinity };
    if (share(thing.score) >= SEEN) {
      for (let kind = 0; kind < kinds; kind++) if (scores[row * kinds + kind]! > rival.score && !isNever(kind) && !alike(kind, thing.kind)) [rival.kind, rival.score] = [kind, scores[row * kinds + kind]!];
    }
    const behind = { kind: 0, score: -Infinity };
    if (never.kind === PERSON) {
      for (let kind = 0; kind < kinds; kind++) if (scores[row * kinds + kind]! > behind.score && isNever(kind) && kind !== PERSON) [behind.kind, behind.score] = [kind, scores[row * kinds + kind]!];
    }
    const at = row * 4;
    found.push({ thing, rival, never, ...(share(behind.score) >= SEEN && { behind }), box: [broken ? NaN : Math.max(thing.score, never.score), places[at]!, places[at + 1]!, places[at + 2]!, places[at + 3]!] });
  }
  return found.sort((a, b) => b.box[0] - a.box[0]);
}

/** Surest first. Things that are equally sure get a fixed order too, so the order of the model's answers never matters. */
export const inOrder = (a: Seen, b: Seen) => b.sure - a.sure || a.kind - b.kind || a.box.x - b.box.x || a.box.y - b.box.y || a.box.w - b.box.w || a.box.h - b.box.h || Number(a.doubt) - Number(b.doubt);

/**
 * Everything in the picture that is at least `least` sure, surest first. People, animals and papers are collected
 * from every row first, also where they are only the second guess, and nothing hides them: not something surer in
 * almost the same place, and not each other. Only exact copies go. All other things are kept once each, with what else was
 * said about them, and doubted there.
 * The same goes for those that are almost clear, but they are no reason to doubt anything.
 */
export function settle(rows: Row[], least = SEEN): Seen[] {
  const never: Seen[] = [];
  const rest: Seen[] = [];
  for (const { box: [score, x, y, w, h], ...row } of rows) {
    if (Number.isNaN(score)) continue; // a number is missing, and it may have been the one for a person
    const box = clip({ x: x - w / 2, y: y - h / 2, w, h });
    if (area(box) === 0) continue;
    const [thing, other] = [share(row.thing.score), share(row.never.score)];
    const counts = other >= Math.min(SEEN, Math.max(least, ALMOST));
    if (counts) never.push({ kind: row.never.kind, sure: other, box, doubt: false });
    if (counts && row.behind) never.push({ kind: row.behind.kind, sure: share(row.behind.score), box, doubt: false });
    const next: Seen = row.never.score >= row.thing.score ? { kind: row.never.kind, sure: other, box, doubt: false } : { kind: row.thing.kind, sure: thing, box, doubt: other >= SEEN, rival: row.rival ? share(row.rival.score) : 0 };
    if (next.sure >= least && !(isNever(next.kind) && counts)) rest.push(next);
  }
  const kept = never.sort(inOrder).filter((one, i, all) => all.findIndex((other) => inOrder({ ...other, sure: one.sure }, one) === 0) === i);
  for (const next of rest.sort(inOrder)) {
    const twins = kept.filter((other) => samePlace(other, next));
    if (isNever(next.kind)) {
      if (twins.every(({ kind }) => isNever(kind))) kept.push(next);
      continue;
    }
    // Another kind of thing may be the best guess of another answer here, or the second guess of one that agrees on the best.
    const others = rest.filter((other) => !isNever(other.kind) && samePlace(other, next)).map((other) => (alike(other.kind, next.kind) ? other.rival ?? 0 : other.sure));
    // It stays next to a person, an animal or a paper, but it may be the same thing.
    const one: Seen = { ...next, doubt: next.doubt || kept.some((other) => isNever(other.kind) && isClear(other) && (samePlace(other, next) || isOneBox(other, next))), rival: Math.max(next.rival ?? 0, ...others) };
    const same = twins.filter((twin) => !isNever(twin.kind) && overlap(twin.box, one.box) >= ONE).sort((a, b) => overlap(b.box, one.box) - overlap(a.box, one.box))[0];
    if (same) (same.also ??= []).push(one);
    else kept.push(one);
  }
  return kept.sort(inOrder);
}

export const isClear = ({ sure }: Seen) => sure >= SEEN;
/** Sure enough to get a box of its own. */
export const isShown = ({ sure, doubt }: Seen) => sure >= SHOW && !doubt;
/** The people, animals and papers under the finger. A faint one counts only when nothing there is surer. */
function neversAt(seen: Seen[], at: Point, least = SEEN): Seen[] {
  const here = seen.filter(({ box }) => holds(box, at));
  const surest = Math.max(...here.filter(({ kind }) => !isNever(kind)).map(({ sure }) => sure));
  return here.filter((one) => isNever(one.kind) && (one.sure >= least || one.sure >= surest));
}

/** Something in one look or in both, with its place in the whole picture. */
type Sight = {
  one: Seen;
  /** Only the closer look has it. */
  close: boolean;
  /** It goes on where the closer look ends, so we see only a part of it. */
  cut: boolean;
  /** Clear enough to win on a person, an animal or a paper. */
  strong: boolean;
  /** One of the looks has it in the very place of somebody who is too faint to be sure of. */
  almost?: boolean;
};
const ofWhole = (one: Seen): Sight => ({ one, close: false, cut: false, strong: isShown(one) });

/** Up to this many times as large counts as about as large. */
const ALIKE = 1.5;
/**
 * What may win a tap on these people, animals and papers: something clearly there that people hold or wear. On an animal
 * or a paper it must also be clearly smaller, such as a collar. Anything as large is beside or behind it.
 */
function beats({ one, strong }: Sight, nevers: Seen[]): boolean {
  const [smallest] = nevers.filter(({ kind }) => kind === PERSON).sort((a, b) => area(a.box) - area(b.box));
  return strong && isPortable(one.kind) && (!smallest || fitsPerson(one, smallest.box)) && nevers.every(({ kind, box }) => kind === PERSON || area(one.box) * ALIKE < area(box));
}

/** Two things are equally near when the finger is this much nearer to one middle than to the other, or less, in boxes. */
const TIE = 0.1;
/** How far the finger is from its middle, in boxes. */
const away = ({ box }: Seen, at: Point) => Math.hypot((at.x - middle(box).x) / box.w, (at.y - middle(box).y) / box.h);

/** The one of `may` that is nearest among the smallest, and all others that are about as small and nearly as near, or cut off. */
function nearest(sights: Sight[], at: Point, may = sights): Sight[] {
  const small = Math.min(...sights.filter((one) => may.includes(one)).map(({ one }) => area(one.box)));
  const smallest = Math.min(...sights.map(({ one }) => area(one.box)).filter((size) => size * ALIKE >= small));
  const alikes = sights.filter(({ one }) => area(one.box) >= smallest && area(one.box) <= smallest * ALIKE).sort((a, b) => away(a.one, at) - away(b.one, at) || inOrder(a.one, b.one));
  const best = alikes.find((one) => may.includes(one));
  return best ? [best, ...alikes.filter((other) => other !== best && (other.cut || away(other.one, at) - away(best.one, at) < TIE))] : [];
}

/**
 * What is under the finger: the smallest thing there, or of things about as small, the one whose middle is nearest.
 * What a person holds or wears comes before the person, and anything on a bed or a desk before the bed or the desk.
 * More than one when nobody can tell: all that are about as small and nearly as near, and any part of something about as
 * small. That counts what may not win on a person too, for a person behind two things does not tell which one was meant.
 */
function pick(sights: Sight[], at: Point): Sight[] {
  const here = sights.filter(({ one }) => holds(one.box, at));
  const nevers = neversAt(here.map(({ one }) => one), at);
  const things = here.filter(({ one }) => !isNever(one.kind));
  const may = nevers.length ? things.filter((one) => beats(one, nevers)) : things;
  if (nevers.length && !may.length) return nearest(here.filter(({ one }) => nevers.includes(one)), at);
  // On it, or clearly smaller than it. A bottle beside a chair, both about as large, says nothing about the chair.
  const isUnder = ({ one: big }: Sight) => isBig(big.kind) && things.some(({ one }) => isShown(one) && !isBig(one.kind) && (area(one.box) * ALIKE < area(big.box) || cover(big.box, one.box) >= 0.65));
  return nearest(things.filter((one) => !isUnder(one)), at, may);
}
export const under = (seen: Seen[], at: Point) => pick(seen.map(ofWhole), at)[0]?.one;

/**
 * Of answers in one place `settle` keeps the surest, but two things that cross can come that close too. So when the finger is
 * only on another one of them, that one counts here.
 */
const underFinger = (seen: Seen[], at: Point) => seen.map((one) => (holds(one.box, at) ? one : one.also?.find((other) => holds(other.box, at) && isClear(other) === isClear(one)) ?? one)).sort(inOrder);

/** A square around the tap, half as wide as the picture's shorter side, kept inside the picture. It grows until all of `thing` is in it, for a slice of something large looks like something else. */
export function around(at: Point, width: number, height: number, thing?: Box): Box {
  const room = thing && withRoom(thing);
  const reach = (from: number, size: number, place: number) => 2 * Math.max(place - from, from + size - place);
  const side = Math.max(Math.min(width, height) / 2, room ? reach(room.x, room.w, at.x) * width : 0, room ? reach(room.y, room.h, at.y) * height : 0);
  const [w, h] = [Math.min(1, side / width), Math.min(1, side / height)];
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

/** How many faint small things may have been meant. An empty wall also gives faint answers, about the whole picture. */
function hintsAt(seen: Seen[], at: Point, look: Box): number {
  const [faint, ...others] = pick(seen.filter((one) => !isClear(one)).map(ofWhole), at);
  return !faint || isNever(faint.one.kind) || isBig(faint.one.kind) || cut(faint.one, look) || area(faint.one.box) >= 0.8 ? 0 : 1 + others.length;
}

/** Whether the first look settles the tap. If not, `decide` needs a closer look around it. Nobody holds anything between two animals. */
export function needsCloserLook(seen: Seen[], at: Point): boolean {
  const [hit, ...others] = pick(underFinger(seen, at).filter(isClear).map(ofWhole), at);
  if (hit && isNever(hit.one.kind)) return !others.length || [hit, ...others].some(({ one }) => one.kind === PERSON);
  if (!hit || others.length) return true;
  return isBig(hit.one.kind) || !isShown(hit.one);
}

/** What a closer look at the area `look` saw, with its place in the whole picture. */
export const inWhole = (one: Seen, look: Box): Seen => ({ ...one, box: { x: look.x + one.box.x * look.w, y: look.y + one.box.y * look.h, w: one.box.w * look.w, h: one.box.h * look.h } });

/** Both looks as one list, with places in the whole picture. What both have is there once, as the surer one saw it. */
function together(seen: Seen[], closer: Seen[], at: Point, look: Box): Sight[] {
  const sights = [...seen].sort(inOrder).map(ofWhole);
  const both = new Set<Sight>();
  const near = [...closer].sort(inOrder).map((one): Sight => ({ one: inWhole(one, look), close: true, cut: cut(one, look), strong: isShown(one) && one.sure >= KNOWN }));
  for (const sight of near) {
    const twin = isNever(sight.one.kind) || sight.cut ? undefined : sights.filter((other) => !other.close && !both.has(other) && !isNever(other.one.kind) && samePlace(other.one, sight.one))
      .sort((a, b) => overlap(b.one.box, sight.one.box) - overlap(a.one.box, sight.one.box))[0];
    if (!twin) { sights.push(sight); continue; }
    both.add(twin);
    // One of the looks has it in the very place of somebody, and being surer of it in the other look does not take them away.
    const doubt = twin.one.doubt || sight.one.doubt;
    const isIn = (all: Sight[], here: Seen) => all.some(({ one }) => isNever(one.kind) && one.sure >= ALMOST && (samePlace(one, here) || isOneBox(one, here)));
    twin.almost = isIn(sights.filter(({ close }) => !close), twin.one) || isIn(near, sight.one);
    const [best, other] = sight.one.sure > twin.one.sure ? [sight.one, twin.one] : [twin.one, sight.one];
    const rival = Math.max(best.rival ?? 0, alike(best.kind, other.kind) ? other.rival ?? 0 : other.sure);
    if (holds(other.box, at) && !holds(best.box, at)) {
      // The two looks never put it in exactly the same place. It stays where the finger is on it, and another kind there is in doubt.
      twin.one = alike(best.kind, other.kind) ? { ...best, box: other.box, rival } : { ...other, rival: Math.max(other.rival ?? 0, best.sure) };
    } else twin.one = rival > (best.rival ?? 0) ? { ...best, rival } : best;
    twin.strong = !doubt && (twin.strong || sight.strong);
    if (doubt) twin.one = { ...twin.one, doubt };
  }
  // When each look sees something else in about one place, nobody can tell which it is.
  const alone = sights.filter((sight) => !both.has(sight) && !sight.cut && !isNever(sight.one.kind) && isClear(sight.one));
  for (const a of alone.filter(({ close }) => !close)) for (const b of alone.filter(({ close }) => close)) {
    if (alike(a.one.kind, b.one.kind) || overlap(a.one.box, b.one.box) < 0.5) continue;
    [a.one, b.one] = [{ ...a.one, rival: Math.max(a.one.rival ?? 0, b.one.sure) }, { ...b.one, rival: Math.max(b.one.rival ?? 0, a.one.sure) }];
  }
  // Where the closer look sees a person, an animal or a paper, nothing wins that it does not see too.
  const living = near.some(({ one }) => isNever(one.kind) && isClear(one) && holds(one.box, at));
  return sights.map((sight) => (living && !sight.close && !both.has(sight) ? { ...sight, strong: false } : sight));
}

/**
 * Which thing was tapped. `seen` is what the whole picture has, and `closer` is what a closer look at the area
 * `look` has, with places as shares of that area. Both with faint things included. Which of the two looks found
 * something makes no difference, unless the closer look cuts it off.
 */
export function decide(whole: Seen[], at: Point, look?: Box, near: Seen[] = []): Seen | "closer" | "nothing" {
  const seen = underFinger(whole, at);
  const closer = look ? underFinger(near, { x: (at.x - look.x) / look.w, y: (at.y - look.y) / look.h }) : near;
  const sights = look ? together(seen, closer, at, look) : seen.map(ofWhole);
  /** The big thing of the whole picture, seen again. The closer look often sees only a part of it, or gives it another name. */
  const isPart = ({ one, close, cut }: Sight) => close && isBig(one.kind) && sights.some(({ one: big, close }) => !close && isBig(big.kind) && isClear(big) && holds(big.box, at) &&
    (alike(big.kind, one.kind) || (cut && overlap(shared(big.box, look!), one.box) >= 0.65)));
  const clear = sights.filter((one) => isClear(one.one) && !(one.cut && isPart(one)));
  const slack = look ? { x: SLACK * look.w, y: SLACK * look.h } : { x: 0, y: 0 };
  const reaches = ({ box: { x, y, w, h } }: Seen) => holds({ x: x - slack.x, y: y - slack.y, w: w + 2 * slack.x, h: h + 2 * slack.y }, at);

  /**
   * Somebody may be there, but too faint to be sure. What would lose to them, or may be them, is not sent. How sure
   * something bigger behind it is says nothing about them.
   */
  function loses(best: Sight): boolean {
    const faint = [seen, look ? closer.map((one) => inWhole(one, look)) : []].flatMap((all) => neversAt(all.filter(({ kind, box }) => !isBig(kind) || area(box) <= area(best.one.box)), at, ALMOST));
    const itself = !best.one.doubt && sights.some(({ one }) => isNever(one.kind) && one.sure >= ALMOST && (samePlace(one, best.one) || isOneBox(one, best.one)));
    return itself || (!best.one.doubt && !!best.almost) || (faint.length > 0 && !beats(best, faint));
  }

  let group = pick(clear, at);
  if (group[0] && isNever(group[0].one.kind)) {
    // Only when they are barely seen may the finger have missed something they hold. The looks may also contradict each other.
    const nevers = clear.map(({ one }) => one).filter(({ kind, box }) => isNever(kind) && holds(box, at));
    const missed = nevers.every(({ sure }) => sure < SHOW) && clear.some((sight) => isShown(sight.one) && reaches(sight.one) && !holds(sight.one.box, at) && beats({ ...sight, strong: true }, nevers));
    const [first, ...others] = pick(seen.filter((one) => isShown(one) || (isNever(one.kind) && isClear(one))).map(ofWhole), at);
    const alone = first && !isNever(first.one.kind) && !isBig(first.one.kind) && !others.some(({ one }) => isPortable(one.kind));
    return missed || alone ? "closer" : "nothing";
  }
  const parts = group.length > 0 && group.every(isPart);
  if (parts) {
    // Two parts of the big thing are no tie, but a part and something small are.
    group = pick(clear.filter((one) => !isPart(one)), at);
    if (group[0] && !isBig(group[0].one.kind)) return "closer";
  }
  const hints = look ? Math.max(hintsAt(closer, { x: (at.x - look.x) / look.w, y: (at.y - look.y) / look.h }, look), hintsAt(seen, at, WHOLE)) : 0;
  const big = group[0] && isBig(group[0].one.kind) ? group[0].one : undefined;
  if (look && group.length < 2 && !clear.some(({ one }) => !isNever(one.kind) && !isBig(one.kind) && holds(one.box, at))) {
    // The finger may land just beside something small, also when that stands on something big.
    const behind = (one: Seen) => !big || !isBig(one.kind) || (area(one.box) * ALIKE < area(big.box) && cover(big.box, one.box) >= 0.65);
    const beside = clear.filter((one) => !isNever(one.one.kind) && !holds(one.one.box, at) && reaches(one.one) && behind(one.one));
    if (!beside.every(isPart)) {
      if (parts) return "closer";
      group = beside;
    } else if (beside[0] && loses(beside[0])) return "closer"; // The finger is on somebody faint, so the big thing may not be meant either.
  }
  const [best] = group;
  if (!best) return hints ? "closer" : "nothing";
  if (group.length > 1 || best.cut || (best.one === big && hints > 1)) return "closer";
  // When the whole picture could not tell two things apart, only something clearly smaller on top of them settles it.
  const tied = pick(seen.filter(isClear).map(ofWhole), at);
  if (tied.length > 1 && tied.some(({ one }) => area(best.one.box) * ALIKE >= area(one.box))) return "closer";
  // Between two animals the whole picture alone gives nothing, so something found there while one of them is faint is not sent.
  // Each may be the last one that counts: somebody still fainter does not make the two any clearer.
  const living = look ? seen.filter((one) => isNever(one.kind) && one.sure >= ALMOST) : [];
  const between = living.some(({ sure }) => {
    const two = pick(living.filter((one) => one.sure >= Math.min(sure, SEEN)).map(ofWhole), at);
    return two.length > 1 && two.every(({ one }) => one.kind !== PERSON);
  });
  if (loses(best) || between) {
    return clear.some(({ one }) => !isNever(one.kind) && one.sure >= SHOW && reaches(one)) || hints ? "closer" : "nothing";
  }
  if (!holds(best.one.box, at)) {
    // The finger is just beside it. It gets nothing that a finger on its nearest edge would not get.
    // A hair inside that edge, so rounding never puts it beside the thing again.
    const { x, y, w, h } = best.one.box;
    const within = (from: number, size: number, place: number) => Math.min(from + size * (1 - 1e-6), Math.max(from + size * 1e-6, place));
    const on = decide(whole, { x: within(x, w, at.x), y: within(y, h, at.y) }, look, near);
    if (typeof on === "string") return on;
    if (!isOneBox(on, best.one)) return "closer";
    if (on.doubt) return on;
  }
  // Something small may be on the big thing, but we cannot tell what. The big thing is not sent without asking.
  return best.one === big && hints ? { ...big, doubt: true } : best.one;
}

/** Whether another category is about as sure. */
export const isUnsure = ({ sure, rival = 0 }: Omit<Seen, "box">) => rival > 0 && rival >= sure * ABOUT;
/** The category of something, if we believe it. */
export const believed = (one: Omit<Seen, "box">): Category | null => (one.sure >= KNOWN && !one.doubt && !isUnsure(one) ? categoryOf(one.kind) : null);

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
