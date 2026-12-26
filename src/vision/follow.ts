import { categoryOf, isNever } from "./kinds";
import { believed, clip, grow, holds, middle, overlap, samePlace, SHOW, WHOLE, type Box, type Point, type Seen, type Thing } from "./things";

export const MOST = 6;
/** A thing may be missing in this many pictures in a row and keep its number. */
export const GAP = 3;

type Track = {
  id: number;
  kind: number;
  sure: number;
  /** Where the model last saw it. */
  last: Box;
  /** The same, made smooth. This is what people see. */
  shown: Box;
  /** How far its middle moves from one picture to the next. */
  pace: Point;
  missed: number;
  picked: boolean;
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

/** Keeps numbers on things from picture to picture. */
export function startFollowing() {
  let tracks: Track[] = [];
  let next = 1;

  function fit(track: Track, seen: Seen): number {
    const expected = moved(track.last, track.pace, track.missed + 1);
    const same = track.kind === seen.kind || (categoryOf(track.kind) !== "other" && categoryOf(track.kind) !== null && categoryOf(track.kind) === categoryOf(seen.kind));
    // A small thing can jump further than its own width between two pictures, so things of one kind are compared with room around them.
    const share = same ? overlap(grow(expected, 0.5), grow(seen.box, 0.5)) : overlap(expected, seen.box);
    if (share < (same ? 0.3 : 0.5)) return 0;
    return same ? 1 + share : share;
  }

  function take(track: Track, seen: Seen) {
    const [from, to] = [middle(track.last), middle(seen.box)];
    const steps = track.missed + 1;
    track.pace = { x: (track.pace.x + (to.x - from.x) / steps) / 2, y: (track.pace.y + (to.y - from.y) / steps) / 2 };
    // One odd answer does not change what a thing is. A surer one does, and an old one fades.
    const old = track.sure * 0.9;
    if (track.kind === seen.kind) track.sure = Math.max(old, seen.sure);
    else if (seen.sure >= old) [track.kind, track.sure] = [seen.kind, seen.sure];
    else track.sure = old;
    track.last = seen.box;
    track.shown = smooth(track.shown, seen.box);
    track.missed = 0;
  }

  return {
    /** What is in the next picture, at most six things. Something that is missing for a moment moves on as it did. */
    follow(seen: Seen[]): Thing[] {
      const things = seen.filter(({ kind, doubt }) => !isNever(kind) && !doubt);
      const never = seen.filter(({ kind, doubt }) => isNever(kind) || doubt);
      const pairs = tracks.flatMap((track) => things.map((thing) => ({ track, thing, fit: fit(track, thing) })))
        .filter((pair) => pair.fit > 0).sort((a, b) => b.fit - a.fit);
      const matched = new Set<Track | Seen>();
      for (const { track, thing } of pairs) {
        if (matched.has(track) || matched.has(thing)) continue;
        matched.add(track).add(thing);
        take(track, thing);
      }
      tracks = tracks.filter((track) => {
        if (matched.has(track)) return true;
        track.missed += 1;
        track.shown = moved(track.shown, track.pace);
        // It turned out to be a person, an animal or a paper: the box goes at once.
        return track.missed <= GAP && holds(WHOLE, middle(track.shown)) && !never.some((other) => samePlace(other, { kind: track.kind, box: track.shown }));
      });
      for (const thing of things) {
        if (matched.has(thing) || thing.sure < SHOW) continue;
        tracks.push({ id: next++, kind: thing.kind, sure: thing.sure, last: thing.box, shown: thing.box, pace: { x: 0, y: 0 }, missed: 0, picked: false });
      }
      // What we have a category for comes first. Whatever has a box already keeps it, unless something is clearly surer.
      const rank = ({ kind, sure, picked }: Track) => sure + (picked ? 0.2 : 0) + ((categoryOf(kind) ?? "other") === "other" ? 0 : 1);
      const picked = new Set([...tracks].sort((a, b) => rank(b) - rank(a)).slice(0, MOST));
      for (const track of tracks) track.picked = picked.has(track);
      return tracks.filter((track) => track.picked).map((track) => ({ id: track.id, category: believed({ ...track, doubt: false }), box: clip(track.shown) }));
    },
    /** The number of the thing at this place, or a new one. */
    idAt(box: Box): number {
      const best = tracks.map((track) => ({ id: track.id, share: overlap(track.last, box) })).sort((a, b) => b.share - a.share)[0];
      return best && best.share >= 0.5 ? best.id : next++;
    },
    /** Another picture altogether, such as a chosen photo. Numbers are never used twice. */
    forget() {
      tracks = [];
    },
  };
}
