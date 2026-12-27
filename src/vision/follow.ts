import { alike, canBeHeld, categoryOf, isBig, isNever, PERSON } from "./kinds";
import type { Followed } from "./outlines";
import { ABOUT, believed, clip, cover, holds, inOrder, isClear, isShown, isUnsure, middle, ONE, overlap, samePlace, WHOLE, type Box, type Point, type Seen, type Thing } from "./things";

export const MOST = 6;
/** A thing may be missing in this many pictures in a row and keep its number. */
export const GAP = 3;
/** More things than this in one picture are not followed, and this many tracks are asked how the whole picture moved. So a crowded picture costs no more time than a full one. */
const FOLLOWED = 64;
const ASKED = 8;
const area = (box: Box) => box.w * box.h;
const NONE: Point = { x: 0, y: 0 };
/** How much better each thing must fit where it was than where it was heading, 0 to 1, before all of them count as stopped. */
const STOPS = 0.11;
/** Things whose moves differ by less than this, in boxes, move together. */
const TOGETHER = 0.6;
/** How much better something must fit that moves by its own width in each picture, compared with something that stands still. */
const CALM = 0.15;

function overlapGrown(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w * 1.5, b.x + b.w * 1.5) - Math.max(a.x - a.w * 0.5, b.x - b.w * 0.5);
  if (w <= 0) return 0;
  const h = Math.min(a.y + a.h * 1.5, b.y + b.h * 1.5) - Math.max(a.y - a.h * 0.5, b.y - b.h * 0.5);
  if (h <= 0) return 0;
  return (w * h) / (a.w * a.h * 4 + b.w * b.h * 4 - w * h);
}

type Track = {
  /** 0 for something that was only seen faintly. It has no number and no box yet, but it is known to be another thing than the ones beside it. */
  id: number;
  kind: number;
  sure: number;
  /** Where the model last saw it. */
  last: Box;
  /** The same, made smooth. This is what people see. */
  shown: Box;
  /** How far its middle moves from one picture to the next, made smooth. */
  pace: Point;
  /** The same, between the last two times it was seen. Unknown after one time. */
  step?: Point;
  missed: number;
  /** The same, but a tap on it counts as seen. After more than GAP the number is gone. */
  gone: number;
  /** Made by a tap since the last look. The next look gives it only what no other track is, so a tap cannot change that match. */
  fresh: boolean;
  /** Not when it is only known from a tap: it gets a box once a look is sure enough of it. */
  boxed: boolean;
  picked: boolean;
  /** It had a box, but is now in one place with something that has one. It gets its box back when they part. */
  covered: boolean;
  /** Another category was about as sure when it was last seen. */
  unsure: boolean;
  /** How sure the last answer for it was. `sure` also remembers the ones before. */
  now: number;
  /** The smallest clear person who had this thing in front of them when it was last seen, such as the hand that holds it. */
  holder: Box | undefined;
  /** Whether a whole look has seen this track since it was made. */
  inWhole: boolean;
  /** Whether a tap on it saw something else beside it. */
  crowded: boolean;
  /** A person, an animal or a paper is there now. No box, but the number stays for a moment, as for anything missing. */
  hidden?: boolean;
  /** What it was before a surer answer of another kind took its place, where that was last seen, and how many pictures ago. */
  was?: { kind: number; box: Box; ago: number };
};

const moved = (box: Box, by: Point, times = 1): Box => ({ ...box, x: box.x + by.x * times, y: box.y + by.y * times });

/** Small shakes are damped. The further the thing really moved, the less it is held back. */
function smooth(from: Box, to: Box): Box {
  const jump = Math.max(
    Math.abs(to.x - from.x) / to.w, Math.abs(to.x + to.w - from.x - from.w) / to.w,
    Math.abs(to.y - from.y) / to.h, Math.abs(to.y + to.h - from.y - from.h) / to.h,
  );
  const part = Math.min(1, 0.4 + 6 * jump);
  const between = (a: number, b: number) => a + (b - a) * part;
  return { x: between(from.x, to.x), y: between(from.y, to.y), w: between(from.w, to.w), h: between(from.h, to.h) };
}

const isThing = ({ kind, doubt }: Seen) => !isNever(kind) && !doubt;
/** What we have a category for comes first, furniture last. */
const rankOf = ({ kind, sure }: Pick<Seen, "kind" | "sure">) => sure + (isBig(kind) ? -1 : (categoryOf(kind) ?? "other") === "other" ? 0 : 1);
/** The things worth following, and then the other answers for them: one of those may be a thing of its own that was beside them before. Looks and taps both use it, so they compare the same things. */
function followed(seen: Seen[]): Seen[] {
  const byRank = (a: Seen, b: Seen) => rankOf(b) - rankOf(a) || inOrder(a, b);
  const things = seen.filter(isThing);
  if (things.length > FOLLOWED) return things.sort(byRank).slice(0, FOLLOWED);
  return [...things, ...things.flatMap(({ also = [] }) => also.filter((one) => isThing(one) && isClear(one))).sort(byRank).slice(0, FOLLOWED - things.length)];
}
/** Where it is now, as far as we know. */
const placeOf = ({ missed, last, shown }: Track) => (missed ? shown : last);
/** Everywhere it may be by now: where it was seen, or further on its way, once for each picture it is missing. */
const placesOf = ({ last, shown, pace, missed }: Track) => [last, shown, ...Array.from({ length: missed }, (_, i) => moved(last, pace, i + 1))];
/**
 * How far a thing is, in boxes, from the nearest place where this track may be. Undefined when it is not that track: the
 * middle of such a place must be in it. So it may have moved by up to half its size, and nothing beside it can say the
 * same, however close.
 */
function farFrom(track: Track, { box }: Seen): number | undefined {
  const far = placesOf(track).map(middle).filter((at) => holds(box, at)).map((at) => Math.hypot((at.x - middle(box).x) / box.w, (at.y - middle(box).y) / box.h));
  return far.length ? Math.min(...far) : undefined;
}
const inView = ({ shown }: Track) => holds(WHOLE, middle(shown));

/** Keeps numbers on things from picture to picture. */
export function startFollowing() {
  let tracks: Track[] = [];
  let next = 1;
  /** The things in the last picture, and which track each of them is. */
  let latest: { thing: Seen; track?: Track }[] = [];
  /** What was tapped since the last look, and which track it is. Something in another place cannot be the same one. */
  let taps: { thing: Seen; track: Track }[] = [];

  /** 0 for no match. The same kind comes first, and the place where a thing was heading before the place where it was. */
  function fitPair(track: Track, seen: Seen, shift: Point = NONE, stopped = 0): { score: number; share: number } {
    // Alone, it may have jumped. But where a tap saw something beside it, that is what a look finds there.
    if (track.crowded && !track.inWhole && farFrom(track, seen) === undefined) return { score: 0, share: 0 };
    const same = alike(track.kind, seen.kind);
    // One odd answer for the same thing gives a kind that was not here before. What has a number itself did not turn into something else, also when it was missing just now.
    if (!same && tracks.some((other) => other.id && !other.fresh && alike(other.kind, seen.kind))) return { score: 0, share: 0 };
    // A small thing can jump further than its own width between two pictures, so things of one kind are compared with room around them.
    const compare = (box: Box) => {
      const shifted = shift.x === 0 && shift.y === 0 ? box : moved(box, shift);
      return same ? overlapGrown(shifted, seen.box) : overlap(shifted, seen.box);
    };
    // With that room, a jump of its own width is 0.33 straight on and 0.27 at an angle.
    // Another kind may be one odd answer for the same thing, but only in one place with it, as in `samePlace`.
    const least = same ? 0.25 : 0.65;
    const ahead = compare(moved(track.last, track.pace, Math.max(0, track.missed + 1 - stopped)));
    // It may just have started to move, or have slowed down or stopped anywhere on its way while it was missing. But in a
    // row of the same things that moves, each soon stands where the next one was, so this only counts for what is left.
    let back = compare(moved(track.last, track.step ?? track.pace, track.missed + 1));
    for (let steps = 0; steps <= track.missed; steps++) back = Math.max(back, compare(moved(track.last, track.pace, steps)));
    // Missing for a picture or more, it had time for more than one jump, also when it stood still before. What only a tap
    // found may simply not be seen by a look, so there something else is more likely.
    if (same && track.missed && track.inWhole) {
      const [from, to] = [middle(track.last), middle(seen.box)];
      const left = track.missed / (track.missed + 1);
      back = Math.max(back, compare(moved(track.last, { x: to.x - from.x, y: to.y - from.y }, left)));
    }
    const best = Math.max(ahead, back);
    // Where it was heading counts for half. When one of a moving row is missed, the others stand exactly where their
    // neighbours were, as if the row had stopped, and only the way they moved tells them apart.
    // Of two that fit about as well, the one that stands still is there, and not the one that was on its way to that place.
    const haste = CALM * Math.min(1, Math.hypot(track.pace.x / track.last.w, track.pace.y / track.last.h));
    const share = best >= least ? Math.max(0.01, (ahead + best) / 2 - haste) : 0;
    const ranked = ahead >= least ? 1 + ahead - haste : share;
    return { score: ranked && same ? 2 + ranked : ranked, share };
  }

  /**
   * Which thing is which track. Looks and taps both decide it here, so they give one thing the same number. In the
   * very same picture as last time nothing has moved, so there the answer stays. A tap is on a picture people saw, so it
   * never moves anything on. The next look may be a new picture that only seems the same.
   */
  function match(things: Seen[], next = false): Map<Seen, Track> {
    const matched = matchAll(things, next);
    // Something of another kind stood in front of a thing and had its number. When they part, the thing gets it back.
    for (const [thing, track] of [...matched]) {
      const back = things.filter((one) => !matched.get(one)?.id && !samePlace(one, thing) && isBack(track, one, things)).sort((a, b) => overlap(b.box, track.was!.box) - overlap(a.box, track.was!.box))[0];
      if (!back) continue;
      matched.delete(thing);
      matched.set(back, track);
    }
    return matched;
  }
  /** Whether this is what the track was before, now apart from what took its place. */
  const isBack = ({ kind, was }: Track, one: Seen, things: Seen[]) => !!was && was.ago <= GAP && alike(was.kind, one.kind) && !alike(kind, one.kind) &&
    overlapGrown(was.box, one.box) >= 0.25 && things.some((other) => alike(other.kind, kind) && !samePlace(other, one));

  function matchAll(things: Seen[], next: boolean): Map<Seen, Track> {
    if (things.length === latest.length && things.every((thing, i) => inOrder(thing, latest[i]!.thing) === 0)) {
      const swapped = next && crossed(things);
      if (swapped) return swapped;
      return new Map(things.flatMap((thing, i) => { const { track } = latest[i]!; return track ? [[thing, track] as const] : []; }));
    }
    const old = tracks.filter(({ fresh }) => !fresh);
    const base = matchWithShift(things, old, NONE);
    let best = { matched: base.matched, value: base.value, dist: 0 };
    if (old.length <= 1) return best.matched;
    // Everything may also have stopped at once, in this picture or in one before it in which nothing or not all of it was seen. When a row moves by about one place and one is missed, both fit, and then
    // it moves on: so this must fit clearly better.
    // Only things that move together stop together, as when the camera does. Two that come towards each other do not.
    const asked = old.length <= ASKED ? old : [...old].sort((a, b) => Number(b.picked) - Number(a.picked) || rankOf(b) - rankOf(a) || a.id - b.id).slice(0, ASKED);
    const stops = new Map<Track, number>();
    const grouped = new Set<Track>();
    for (const first of asked) {
      if (grouped.has(first) || (first.pace.x === 0 && first.pace.y === 0)) continue;
      const group = old.filter((track) => !grouped.has(track) && Math.hypot((track.pace.x - first.pace.x) / first.last.w, (track.pace.y - first.pace.y) / first.last.h) < TOGETHER);
      for (const track of group) grouped.add(track);
      if (group.length < 2) continue;
      const longest = Math.max(...group.map(({ missed }) => missed));
      const tries = Array.from({ length: longest + 1 }, (_, i) => new Map([...stops, ...group.map((track) => [track, i + 1] as const)]));
      const [still] = tries.map((tried) => ({ ...matchWithShift(things, old, NONE, tried), tried })).sort((a, b) => b.value - a.value);
      const size = [...still!.matched.values()].filter((track) => group.includes(track)).length;
      if (still!.value <= best.value + STOPS * size) continue;
      best = { matched: still!.matched, value: still!.value, dist: 0 };
      for (const [track, stopped] of still!.tried) stops.set(track, stopped);
    }
    if (things.length <= 1) return best.matched;
    const seenMoves = new Set<string>();
    for (const track of asked) {
      const to = middle(moved(track.last, track.pace, track.missed + 1));
      for (const thing of things) {
        if (!alike(track.kind, thing.kind) || fitPair(track, thing).score <= 0) continue;
        const from = middle(thing.box);
        const shift = { x: from.x - to.x, y: from.y - to.y };
        if (shift.x === 0 && shift.y === 0) continue;
        const key = `${shift.x},${shift.y}`;
        if (seenMoves.has(key)) continue;
        seenMoves.add(key);
        const { matched, value } = matchWithShift(things, old, shift);
        const net = value - 1;
        const dist = shift.x * shift.x + shift.y * shift.y;
        if (net > best.value + 1e-9 || (Math.abs(net - best.value) <= 1e-9 && dist < best.dist - 1e-9)) {
          best = { matched, value: net, dist };
        }
      }
    }
    return best.matched;
  }

  /**
   * Things of one kind that cross can stand exactly where the others were, so the picture seems to be the last one again.
   * Then each lands on the place of another when it moves on as it did, and somebody lands on its own. In a picture that
   * really comes twice that cannot be: a row that moves on always leaves one place empty. What others do says nothing about it.
   */
  function crossed(things: Seen[]): Map<Seen, Track> | undefined {
    const lands = latest.map(({ track }) => {
      if (!track) return -1;
      const ahead = moved(track.last, track.pace, track.missed + 1);
      const [there] = things.map((thing, i) => ({ i, by: alike(track.kind, thing.kind) ? overlap(ahead, thing.box) : 0 })).filter(({ by }) => by >= 0.7).sort((a, b) => b.by - a.by);
      return there ? there.i : -1;
    });
    const matched = new Map<Seen, Track>();
    let any = false;
    for (const [i, { track }] of latest.entries()) {
      if (!track) continue;
      // From place to place, until it comes back to where it began or ends where nothing goes on.
      let place = lands[i]!;
      for (let steps = 0; place >= 0 && place !== i && steps < latest.length; steps++) place = lands[place]!;
      const swaps = place === i && lands[i] !== i;
      any ||= swaps;
      matched.set(things[swaps ? lands[i]! : i]!, track);
    }
    return any ? matched : undefined;
  }

  function matchBest(things: Seen[], among: Track[]): Map<Seen, Track> {
    return matchWithShift(things, among, NONE).matched;
  }

  function matchWithShift(things: Seen[], among: Track[], shift: Point, stops?: Map<Track, number>): { matched: Map<Seen, Track>; value: number } {
    const n = among.length;
    const m = things.length;
    const shares = new Float64Array(n * m);
    const sames = new Uint8Array(n * m);
    const pairs: { track: number; thing: number; score: number; share: number }[] = [];
    for (let i = 0; i < n; i++) {
      const track = among[i]!;
      for (let j = 0; j < m; j++) {
        const { score, share } = fitPair(track, things[j]!, shift, stops?.get(track));
        if (score > 0) {
          pairs.push({ track: i, thing: j, score, share });
          shares[i * m + j] = share;
          sames[i * m + j] = score > 2 ? 1 : 0;
        }
      }
    }
    pairs.sort((a, b) => b.score - a.score);
    const matchTrack = new Int32Array(n).fill(-1);
    const matchThing = new Int32Array(m).fill(-1);
    let value = 0;
    for (const { track, thing, share } of pairs) {
      if (matchTrack[track] !== -1 || matchThing[thing] !== -1) continue;
      matchTrack[track] = thing;
      matchThing[thing] = track;
      value += share;
    }
    const better = (sameDelta: number, shareDelta: number) =>
      sameDelta > 0 || (sameDelta === 0 && shareDelta > 1e-9);
    let changed = n > 1 && m > 1;
    let passes = 0;
    while (changed && passes++ < n + m) {
      changed = false;
      for (let t1 = 0; t1 < n; t1++) {
        const h1 = matchTrack[t1]!;
        if (h1 === -1) continue;
        const c1 = t1 * m;
        for (let t2 = t1 + 1; t2 < n; t2++) {
          const h2 = matchTrack[t2]!;
          if (h2 === -1) continue;
          const c2 = t2 * m;
          const s12 = shares[c1 + h2]!;
          const s21 = shares[c2 + h1]!;
          if (s12 === 0 || s21 === 0) continue;
          const dSame = sames[c1 + h2]! + sames[c2 + h1]! - sames[c1 + h1]! - sames[c2 + h2]!;
          const dShare = s12 + s21 - shares[c1 + h1]! - shares[c2 + h2]!;
          if (better(dSame, dShare)) {
            matchTrack[t1] = h2;
            matchTrack[t2] = h1;
            matchThing[h2] = t1;
            matchThing[h1] = t2;
            value += dShare;
            changed = true;
            break;
          }
        }
        if (changed) break;
        for (let h2 = 0; h2 < m; h2++) {
          if (matchThing[h2] !== -1) continue;
          const s12 = shares[c1 + h2]!;
          if (s12 === 0) continue;
          let took = false;
          for (let t2 = 0; t2 < n; t2++) {
            if (matchTrack[t2] !== -1 || shares[t2 * m + h1]! === 0) continue;
            value += s12 + shares[t2 * m + h1]! - shares[c1 + h1]!;
            matchTrack[t1] = h2;
            matchThing[h2] = t1;
            matchTrack[t2] = h1;
            matchThing[h1] = t2;
            took = true;
            break;
          }
          if (took) { changed = true; break; }
          const dSame = sames[c1 + h2]! - sames[c1 + h1]!;
          const dShare = s12 - shares[c1 + h1]!;
          if (better(dSame, dShare)) {
            matchThing[h1] = -1;
            matchTrack[t1] = h2;
            matchThing[h2] = t1;
            value += dShare;
            changed = true;
            break;
          }
        }
        if (changed) break;
        for (let t2 = 0; t2 < n; t2++) {
          if (matchTrack[t2] !== -1) continue;
          const s21 = shares[t2 * m + h1]!;
          if (s21 === 0) continue;
          const dSame = sames[t2 * m + h1]! - sames[c1 + h1]!;
          const dShare = s21 - shares[c1 + h1]!;
          if (better(dSame, dShare)) {
            matchTrack[t1] = -1;
            matchTrack[t2] = h1;
            matchThing[h1] = t2;
            value += dShare;
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
    }
    const matched = new Map<Seen, Track>();
    for (let i = 0; i < n; i++) {
      const j = matchTrack[i]!;
      if (j !== -1) matched.set(things[j]!, among[i]!);
    }
    return { matched, value };
  }

  /** A new thing, with a number unless it is only `faint`. `fresh` when a tap made it, and no look has seen it yet. */
  function add(one: Seen, fresh: boolean, holder?: Box, faint = false): Track {
    const { kind, sure, box } = one;
    const track: Track = { id: faint ? 0 : next++, kind, sure, now: sure, last: box, shown: box, pace: NONE, missed: 0, gone: 0, fresh, boxed: !fresh && !faint, picked: false, covered: false, unsure: isUnsure(one), holder, inWhole: !fresh, crowded: false };
    tracks.push(track);
    return track;
  }

  function take(track: Track, seen: Seen) {
    const [from, to] = [middle(track.last), middle(seen.box)];
    const steps = track.missed + 1;
    const step = { x: (to.x - from.x) / steps, y: (to.y - from.y) / steps };
    // Seen twice, the difference is all we know. Only from the third time on there is something to smooth.
    track.pace = track.step ? { x: (track.pace.x + step.x) / 2, y: (track.pace.y + step.y) / 2 } : step;
    track.step = step;
    // One odd answer does not change what a thing is. A surer one does, and an old one fades.
    const old = track.sure * 0.9;
    if (track.kind === seen.kind) track.sure = Math.max(old, seen.sure);
    else if (seen.sure >= old) [track.kind, track.sure] = [seen.kind, seen.sure];
    else track.sure = old;
    track.now = seen.sure;
    track.last = seen.box;
    track.shown = smooth(track.shown, seen.box);
    track.unsure = isUnsure(seen);
    track.missed = track.gone = 0;
    track.hidden = false;
    track.inWhole = true;
    track.boxed ||= !!track.id && isShown(seen);
  }

  return {
    /** What is in the next picture, at most six things. Something that is missing for a moment moves on as it did. */
    follow(seen: Seen[]): Thing[] {
      const things = followed(seen);
      const never = seen.filter((one) => !isThing(one));
      const people = never.filter((other) => other.kind === PERSON && isClear(other));
      const holderOf = (box: Box) => people.map((other) => other.box).filter((other) => cover(other, box) >= 0.65).sort((a, b) => area(a) - area(b))[0];
      const matched = match(things, true);
      // What was tapped since the last picture gets what is left. It may have moved a little since the tap.
      const known = new Set(matched.values());
      for (const [thing, track] of matchBest(things.filter((one) => !matched.has(one)), tracks.filter((one) => one.fresh && !known.has(one)))) matched.set(thing, track);
      // The surest answer speaks for a thing, unless it is a thing with a number of its own.
      for (const thing of [...things].sort(inOrder)) {
        if (matched.get(thing)?.id) continue;
        const [less] = [...matched].filter(([other, { id }]) => id && inOrder(other, thing) > 0 && samePlace(other, thing)).sort(([a], [b]) => overlap(b.box, thing.box) - overlap(a.box, thing.box));
        if (!less) continue;
        matched.delete(less[0]);
        matched.set(thing, less[1]);
      }
      for (const [thing, track] of matched) {
        if (isBack(track, thing, things)) [track.kind, track.sure, track.was] = [thing.kind, thing.sure, undefined];
        const [kind, box] = [track.kind, track.last];
        take(track, thing);
        if (track.was) track.was.ago += 1;
        else if (!alike(kind, track.kind)) track.was = { kind, box, ago: 1 };
        // It is again what it was, or that is gone for too long.
        if (track.was && (track.was.ago > GAP || alike(track.was.kind, track.kind))) track.was = undefined;
        const still = track.was && things.find((one) => !matched.has(one) && alike(one.kind, track.was!.kind) && samePlace(one, { kind: one.kind, box: track.was!.box }));
        if (still) [track.was!.box, track.was!.ago] = [still.box, 0];
        track.holder = holderOf(thing.box);
      }
      const found = new Set(matched.values());
      taps = [];
      tracks = tracks.filter((track) => {
        track.fresh = false;
        if (found.has(track)) return true;
        track.missed += 1;
        track.gone += 1;
        track.shown = moved(track.shown, track.pace);
        // It turned out to be a person, an animal or a paper: or one is in front of it: the box goes at once, except what a clearly
        // larger person holds. A hand may be no larger than the phone in it. Then it looks more like that hand than like the phone.
        const [from, to] = [middle(track.last), middle(track.shown)];
        const hands = track.holder ? [track.holder, moved(track.holder, { x: to.x - from.x, y: to.y - from.y })] : [];
        const held = (other: Seen, box: Box) => other.kind === PERSON && canBeHeld(track.kind) &&
          (area(other.box) > area(box) * 1.5 || hands.some((hand) => overlap(other.box, hand) > overlap(other.box, box)));
        const taken = (other: Seen, box: Box) => samePlace(other, { kind: track.kind, box }) ||
          (isNever(other.kind) && isClear(other) && !held(other, box) && cover(other.box, box) >= 0.65);
        track.hidden ||= never.some((other) => [track.shown, track.last].some((box) => taken(other, box)));
        return track.gone <= GAP;
      });
      // Something new gets a number, unless it is in one place with something that has one.
      for (const thing of [...things].sort(inOrder)) {
        const track = matched.get(thing);
        if (track?.id) continue;
        if ([...matched].some(([other, { id }]) => id && samePlace(other, thing))) matched.delete(thing);
        else if (isShown(thing)) {
          if (track) [track.id, track.boxed] = [next++, true];
          else matched.set(thing, add(thing, false, holderOf(thing.box)));
        } else if (!track && !tracks.some((other) => other.id && other.missed && alike(other.kind, thing.kind))) {
          // Too faint for a box. It is another thing than the ones like it, unless one of those is missing and may be this.
          matched.set(thing, add(thing, false, holderOf(thing.box), true));
        }
      }
      const kept = new Set(matched.values());
      tracks = tracks.filter((track) => track.id || track.missed || kept.has(track));
      latest = things.map((thing) => ({ thing, track: matched.get(thing) }));
      // Whatever has a box already keeps it, unless something is clearly surer.
      const rank = (track: Track) => rankOf(track) + (track.picked ? 0.2 : track.covered ? 0.1 : 0);
      // What seems to have left the picture has no box, but it keeps its number for a moment: it may have stopped at the edge.
      const picked: Track[] = [];
      // What is seen now comes before what is only missing.
      const shown = tracks.filter((track) => track.boxed && !track.hidden && track.missed <= GAP && inView(track))
        .sort((a, b) => Number(a.missed > 0) - Number(b.missed > 0) || rank(b) - rank(a));
      const together = (a: Track, b: Track) => samePlace({ kind: a.kind, box: placeOf(a) }, { kind: b.kind, box: placeOf(b) });
      // Of two that are seen in one place, a tap takes the one that is clearly surer now. So that one has the outline too.
      const beaten = (track: Track) => !track.missed && shown.some((other) => !other.missed && other.now * ABOUT > track.now && together(other, track));
      for (const track of shown) {
        const inOnePlace = beaten(track) || picked.some((other) => together(other, track)) || (track.missed > 0 && shown.some((other) => !other.missed && together(other, track)));
        track.covered = inOnePlace && (track.picked || track.covered);
        if (!inOnePlace && picked.length < MOST) picked.push(track);
      }
      for (const track of tracks) track.picked = picked.includes(track);
      return tracks.filter((track) => track.picked).map((track) => ({ id: track.id, category: track.unsure ? null : believed({ ...track, doubt: false }), box: clip(track.shown) }));
    },
    /** The things of the last look again, with what decides about their outlines. */
    standing: (): Followed[] => tracks.filter((track) => track.picked).map((track) => ({ id: track.id, kind: track.kind, now: track.missed ? 0 : track.now, box: clip(track.shown) })),
    /** Whether it is one of the things with these numbers, or another answer for the same thing. */
    isOneOf(ids: ReadonlySet<number>, one: Seen, seen: Seen[]): boolean {
      const matched = match(followed(seen));
      const itself = matched.get(one);
      return (!!itself && ids.has(itself.id)) || [...matched].some(([thing, track]) => ids.has(track.id) && overlap(thing.box, one.box) >= ONE);
    },
    /**
     * The number of what was tapped: the one it has in a look at the same picture, where `seen` is. A new thing keeps its
     * new number. `closer` is what the closer look saw, with places in the whole picture.
     */
    idOf(tapped: Seen, seen: Seen[] = [], closer: Seen[] = [], at: Point = middle(tapped.box)): number {
      const things = followed(seen);
      // A closer look may have given it a slightly different box, and may do so again in the next tap.
      const samest = <T extends { thing: Seen }>(among: T[]) =>
        among.filter(({ thing }) => samePlace(thing, tapped)).sort((a, b) => overlap(b.thing.box, tapped.box) - overlap(a.thing.box, tapped.box))[0];
      const same = samest(things.map((thing) => ({ thing })))?.thing;
      const matched = match(things);
      // Something new, or something that only the closer look found: it may be a track that nothing else here is.
      const one = same ?? tapped;
      // What has no number of its own, but is in one place with something that has one, is that.
      // But two answers of this very picture that the tap keeps apart are two things, each with its own number.
      const apart = ({ thing }: { thing: Seen }) => !!same && overlap(thing.box, same.box) < ONE && things.some((other) => inOrder(other, thing) === 0);
      const itself = same && matched.get(same);
      const known = same && ((itself?.id ? itself : undefined) ?? samest([...matched].map(([thing, track]) => ({ thing, track })).filter((other) => other.track.id && !apart(other)))?.track);
      const before = samest(taps.filter((other) => !apart(other)))?.track;
      const taken = new Set([...matched.values(), ...taps.map(({ track }) => track)]);
      const all = tracks.flatMap((track) => {
        const far = taken.has(track) || !fitPair(track, one).score ? undefined : farFrom(track, one);
        return far === undefined ? [] : [{ track, far, same: Number(alike(track.kind, one.kind)) }];
      }).sort((a, b) => b.same - a.same || a.far - b.far).map(({ track }) => track);
      // What was only seen faintly comes last, and then the tap gives it its number.
      const [free, faint] = [all.find(({ id }) => id), all.find(({ id }) => !id)];
      // The outline of something that is missing for a moment is still there. A faint answer in its place has none of its own, so the tap means that outline.
      const drawn = isShown(one) ? undefined : tracks.find((other) => other.picked && other.missed > 0 && !taken.has(other) && holds(other.shown, at) && samePlace({ kind: other.kind, box: other.shown }, one));
      const track = known ?? before ?? free ?? drawn ?? itself ?? faint ?? add(one, true);
      track.id ||= next++;
      track.gone = 0;
      track.crowded ||= [...seen, ...closer].some((other) => isThing(other) && !samePlace(other, one) && overlapGrown(other.box, one.box) > 0);
      if (!known && !before) taps.push({ thing: one, track });
      const place = latest.find(({ thing }) => inOrder(thing, one) === 0);
      if (place) place.track ??= track;
      // Two answers that are about equally sure and nearly in the same box are one thing for a finger on both. It has the number
      // of its outline. A finger beside that outline means the other one.
      const outlined = track.picked ? undefined : [...matched].find(([thing, other]) => other.picked && holds(thing.box, at) && samePlace(thing, one) && one.sure * ABOUT <= thing.sure);
      return (outlined?.[1] ?? track).id;
    },
    /** Another picture altogether, such as a chosen photo. Numbers are never used twice. */
    forget() {
      tracks = [];
      latest = [];
      taps = [];
    },
  };
}
