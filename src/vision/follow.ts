import { alike, categoryOf, isBig, isNever } from "./kinds";
import { believed, clip, grow, holds, inOrder, isShown, middle, overlap, samePlace, WHOLE, type Box, type Point, type Seen, type Thing } from "./things";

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
  /** How far its middle moves from one picture to the next, made smooth. */
  pace: Point;
  /** The same, between the last two times it was seen. Unknown after one time. */
  step?: Point;
  missed: number;
  /** Not when it is only known from a tap: it gets a box once a look is sure enough of it. */
  boxed: boolean;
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

const isThing = ({ kind, doubt }: Seen) => !isNever(kind) && !doubt;
const inView = ({ shown }: Track) => holds(WHOLE, middle(shown));

/** Keeps numbers on things from picture to picture. */
export function startFollowing() {
  let tracks: Track[] = [];
  let next = 1;
  /** The things in the last picture, and which track each of them is. */
  let latest: { thing: Seen; track?: Track }[] = [];

  /** 0 for no match. The same kind comes first, and the place where a thing was heading before the place where it was. */
  function fit(track: Track, seen: Seen): number {
    const same = alike(track.kind, seen.kind);
    // A small thing can jump further than its own width between two pictures, so things of one kind are compared with room around them.
    const compare = (box: Box) => (same ? overlap(grow(box, 0.5), grow(seen.box, 0.5)) : overlap(box, seen.box));
    // With that room, a jump of its own width is 0.33 straight on and 0.27 at an angle.
    const least = same ? 0.25 : 0.5;
    const ahead = compare(moved(track.last, track.pace, track.missed + 1));
    // It may just have started to move, or have stopped, also while it was missing. But in a row of the same things
    // that moves, each soon stands where the next one was, so this only counts for what is left.
    const back = Math.max(compare(track.last), compare(moved(track.last, track.step ?? track.pace, track.missed + 1)));
    const share = ahead >= least ? 1 + ahead : back >= least ? back : 0;
    return share && same ? 2 + share : share;
  }

  /**
   * Which thing is which track. Looks and taps both decide it here, so they give one thing the same number. In the
   * very same picture as last time nothing has moved, so there the answer stays.
   */
  function match(things: Seen[]): Map<Seen, Track> {
    if (things.length === latest.length && things.every((thing, i) => inOrder(thing, latest[i]!.thing) === 0)) {
      return new Map(things.flatMap((thing, i) => { const { track } = latest[i]!; return track ? [[thing, track] as const] : []; }));
    }
    return matchBest(things, tracks);
  }

  function matchBest(things: Seen[], among: Track[]): Map<Seen, Track> {
    const pairs = among.flatMap((track) => things.map((thing) => ({ track, thing, fit: fit(track, thing) })))
      .filter((pair) => pair.fit > 0).sort((a, b) => b.fit - a.fit);
    const matched = new Map<Seen, Track>();
    const used = new Set<Track>();
    for (const { track, thing } of pairs) {
      if (used.has(track) || matched.has(thing)) continue;
      used.add(track);
      matched.set(thing, track);
    }
    return matched;
  }

  function add({ kind, sure, box }: Seen, boxed: boolean): Track {
    const track = { id: next++, kind, sure, last: box, shown: box, pace: { x: 0, y: 0 }, missed: 0, boxed, picked: false };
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
    track.last = seen.box;
    track.shown = smooth(track.shown, seen.box);
    track.missed = 0;
    track.boxed ||= isShown(seen);
  }

  return {
    /** What is in the next picture, at most six things. Something that is missing for a moment moves on as it did. */
    follow(seen: Seen[]): Thing[] {
      const things = seen.filter(isThing);
      const never = seen.filter((one) => !isThing(one));
      const matched = match(things);
      for (const [thing, track] of matched) take(track, thing);
      const found = new Set(matched.values());
      tracks = tracks.filter((track) => {
        if (found.has(track)) return true;
        track.missed += 1;
        track.shown = moved(track.shown, track.pace);
        // It turned out to be a person, an animal or a paper: the box goes at once.
        return track.missed <= GAP && !never.some((other) => [track.shown, track.last].some((box) => samePlace(other, { kind: track.kind, box })));
      });
      latest = things.map((thing) => ({ thing, track: matched.get(thing) ?? (isShown(thing) ? add(thing, true) : undefined) }));
      // What we have a category for comes first, furniture last. Whatever has a box already keeps it, unless something is clearly surer.
      const rank = ({ kind, sure, picked }: Track) => sure + (picked ? 0.2 : 0) + (isBig(kind) ? -1 : (categoryOf(kind) ?? "other") === "other" ? 0 : 1);
      // What seems to have left the picture has no box, but it keeps its number for a moment: it may have stopped at the edge.
      const picked = new Set(tracks.filter((track) => track.boxed && inView(track)).sort((a, b) => rank(b) - rank(a)).slice(0, MOST));
      for (const track of tracks) track.picked = picked.has(track);
      return tracks.filter((track) => track.picked).map((track) => ({ id: track.id, category: believed({ ...track, doubt: false }), box: clip(track.shown) }));
    },
    /** The number of what was tapped: the one it has in a look at the same picture, where `seen` is. A new thing keeps its new number. */
    idOf(tapped: Seen, seen: Seen[] = []): number {
      const things = seen.filter(isThing);
      // A closer look may have given it a slightly different box.
      const same = things.filter((one) => samePlace(one, tapped)).sort((a, b) => overlap(b.box, tapped.box) - overlap(a.box, tapped.box))[0];
      const matched = match(things);
      const known = same && matched.get(same);
      if (known) return known.id;
      // Something new, or something that only the closer look found: it may be a track that nothing else here is.
      const one = same ?? tapped;
      const taken = new Set(matched.values());
      const track = matchBest([one], tracks.filter((other) => !taken.has(other))).get(one) ?? add(one, false);
      const place = latest.find(({ thing }) => inOrder(thing, one) === 0);
      if (place) place.track ??= track;
      return track.id;
    },
    /** Another picture altogether, such as a chosen photo. Numbers are never used twice. */
    forget() {
      tracks = [];
      latest = [];
    },
  };
}
