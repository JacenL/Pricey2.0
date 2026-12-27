import { alike, canBeHeld, categoryOf, isBig, isNever, PERSON } from "./kinds";
import { ABOUT, believed, clip, cover, holds, inOrder, isClear, isShown, isUnsure, middle, ONE, overlap, samePlace, WHOLE, type Box, type Point, type Seen, type Thing } from "./things";

export const MOST = 6;
/** A thing may be missing in this many pictures in a row and keep its number. */
export const GAP = 3;
/** More things than this in one picture are not followed, including alternate detections. So a crowded picture costs no more time than a full one. */
const FOLLOWED = 64;
/** Uncertainty of one observed centre, as a fraction of the box on each axis. */
const ERROR = 0.03;
/** Allow for centre rounding on small boxes when testing a common pan.
 * One displacement has two endpoints. Two displacements have four. */
const PAN_ERROR = ERROR * 1.25;
/** Common camera shake per picture for a rigid pan (as in rule 30). */
const SHAKE = 0.07;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const close = (a: Point, b: Point, box: Box, by: number) =>
  Math.abs(a.x - b.x) <= by * box.w && Math.abs(a.y - b.y) <= by * box.h;
const area = (box: Box) => box.w * box.h;
const NONE: Point = { x: 0, y: 0 };
function overlapGrown(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w * 1.5, b.x + b.w * 1.5) - Math.max(a.x - a.w * 0.5, b.x - b.w * 0.5);
  if (w <= 0) return 0;
  const h = Math.min(a.y + a.h * 1.5, b.y + b.h * 1.5) - Math.max(a.y - a.h * 0.5, b.y - b.h * 0.5);
  if (h <= 0) return 0;
  return (w * h) / (a.w * a.h * 4 + b.w * b.h * 4 - w * h);
}

/** Layouts still consistent with a partial view. Empty slots have no public
 * number. Uncontested tracks and replacements use the same slots. */
type Layout = {
  slots: { box: Box; track?: Track; missed: number }[];
  /** Common movement before the gap. Never replace it with a pause. */
  cruise: Point;
  /** Last shift for a pan whose speed was already varying before the gap. */
  step?: Point;
  rigid: boolean;
  /** Below half the separation a shared pan can reverse without crossing a neighbour. */
  radius?: number;
};

/** A pan only supplies a precise common step while the observations
 * still move together along that line. Noise can start during a gap. */
function parallel(shift: Point, pace: Point) {
  return Math.abs(shift.x * pace.y - shift.y * pace.x) <= 1e-9 * Math.hypot(pace.x, pace.y);
}

function alongPan(boxes: Box[], here: Seen[], options: Set<number>[], shift: Point, pace: Point) {
  if (!parallel(shift, pace)) return false;
  return here.every(({ box }, j) => [...options[j]!].every(i =>
    close(middle(moved(boxes[i]!, shift)), middle(box), box, 1e-9)));
}

/** Include the uncertainty of a measured step and both ends of an inferred shift. */
function reaches(layout: Layout, from: Box, to: Box, elapsed: number) {
  const end = middle(to), start = middle(from);
  const near = (by: number, pace: number, size: number) =>
    Math.abs(by) <= elapsed * (Math.max(size, Math.abs(pace)) + 2 * ERROR * size) + 4 * ERROR * size;
  return near(end.x - start.x, layout.cruise.x, from.w) && near(end.y - start.y, layout.cruise.y, from.h);
}

type Track = {
  layouts?: Layout[];
  /** Last movement before a pause, including a pause with the whole row visible. */
  cruise?: Point;

  /** 0 for something that was only seen faintly. It has no number and no box yet, but it is known to be another thing than the ones beside it. */
  id: number;
  kind: number;
  sure: number;
  /** Last raw box, or its position carried along by a visible row. */
  last: Box;
  /** The same, made smooth. This is what people see. */
  shown: Box;
  /** How far its middle moves from one picture to the next, made smooth. */
  pace: Point;
  /** The same, between the last two times it was seen. Unknown after one time. */
  step?: Point;
  interval: number;
  /** Position inferred from a row whose other members were seen. */
  carried?: { box: Box; step: Point; cruise?: Point; row?: Track[]; rigid?: boolean };
  row?: Track[];
  rigid?: boolean;
  missed: number;
  inferred?: number;
  /** Last measured step before the current one, for an uneven row. */
  previousStep?: Point;
  /** Misses counting a tap as a sighting. After more than GAP the number is gone. */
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

const ageOf = (t: Track) => t.missed - (t.inferred ?? 0) + 1;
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

  // Before the first look a tap may already have retired disputed ids.
  // Reuse that decision for the picture. Running it twice would match the
  // replacements against the same frame as if they had moved again.
  let pendingLook: typeof latest | undefined;

  /** 0 for no match. The same kind comes first, and the place where a thing was heading before the place where it was. */
  function fitPair(track: Track, seen: Seen): number {
    // Alone, it may have jumped. But where a tap saw something beside it, that is what a look finds there.
    if (track.crowded && !track.inWhole && farFrom(track, seen) === undefined) return 0;
    const same = alike(track.kind, seen.kind);
    // One odd answer for the same thing gives a kind that was not here before. What has a number itself did not turn into something else, also when it was missing just now.
    if (!same && tracks.some((other) => other.id && !other.fresh && alike(other.kind, seen.kind))) return 0;
    // A small thing can jump further than its own width between two pictures, so things of one kind are compared with room around them.
    const compare = (box: Box) => same ? overlapGrown(box, seen.box) : overlap(box, seen.box);
    // With that room, a jump of its own width is 0.33 straight on and 0.27 at an angle.
    // Another kind may be one odd answer for the same thing, but only in one place with it, as in `samePlace`.
    const least = same ? 0.25 : 0.65;
    const ahead = compare(moved(track.last, track.step ?? track.pace, ageOf(track)));
    // It may just have started to move, or have slowed down or stopped anywhere on its way while it was missing. But in a
    // row of the same things that moves, each soon stands where the next one was, so this only counts for what is left.
    let back = ahead;
    for (let steps = 0; steps <= track.missed; steps++) back = Math.max(back, compare(moved(track.last, track.pace, steps)));
    // Missing for a picture or more, it had time for more than one jump, also when it stood still before. What only a tap
    // found may simply not be seen by a look, so there something else is more likely.
    if (same && ageOf(track) > 1 && track.inWhole) {
      const [from, to] = [middle(track.last), middle(seen.box)];
      const left = (ageOf(track) - 1) / ageOf(track);
      back = Math.max(back, compare(moved(track.last, { x: to.x - from.x, y: to.y - from.y }, left)));
    }
    if (back <= least + 1e-9) return 0;
    return (same ? 2 : 0) + (ahead >= least ? 1 + ahead : back);
  }

  /**
   * Which thing is which track. Looks and taps both decide it here, so they give one thing the same number. In the
   * very same picture as last time nothing has moved, so there the answer stays. A tap is on a picture people saw, so it
   * never moves anything on. The next look may be a new picture that only seems the same.
   */
  function match(things: Seen[], next = false): Map<Seen, Track> {
    if (pendingLook && pendingLook.length === things.length &&
        things.every((one, i) => inOrder(one, pendingLook![i]!.thing) === 0)) {
      return new Map(things.flatMap((one, i) => {
        const track = pendingLook![i]!.track;
        return track ? [[one, track] as const] : [];
      }));
    }
    const matched = matchAll(things, next);
    // Something of another kind stood in front of a thing and had its number. When they part, the thing gets it back.
    for (const [thing, track] of [...matched]) {
      if (!track.was) continue;
      const candidates = things.filter(one => !matched.get(one)?.id && !samePlace(one, thing) && isBack(track, one, things));
      if (candidates.length !== 1) continue;
      const back = candidates[0]!;
      matched.delete(thing);
      matched.set(back, track);
    }
    return matched;
  }
  /** Whether this is what the track was before, now apart from what took its place. */
  const isBack = ({ kind, was }: Track, one: Seen, things: Seen[]) => !!was && was.ago <= GAP && alike(was.kind, one.kind) && !alike(kind, one.kind) &&
    overlapGrown(was.box, one.box) >= 0.25 && things.some((other) => alike(other.kind, kind) && !samePlace(other, one));

  /** Find a largest one-to-one reading. An occupied place can be freed by
   * moving its owner along a chain of other possible places. */
  function assign(edges: number[][], count: number) {
    const owner = new Int32Array(count).fill(-1);
    const used = new Int32Array(count).fill(-1);
    function put(i: number, pass: number): boolean {
      for (const j of edges[i]!) {
        if (owner[j] === -1) {
          owner[j] = i;
          return true;
        }
      }
      for (const j of edges[i]!) {
        if (used[j] === pass) continue;
        used[j] = pass;
        if (put(owner[j]!, pass)) {
          owner[j] = i;
          return true;
        }
      }
      return false;
    }
    for (let i = 0; i < edges.length; i++) put(i, i);
    return owner;
  }

  /** Once every detection has an owner, an edge i -> k means i could
   * take k's place. A chain starting at a free track can change who is
   * missing. A cycle can exchange owners without changing who is missing. */
  function possible(edges: number[][], count: number) {
    const owner = assign(edges, count);
    let size = 0;
    for (const i of owner) if (i >= 0) size++;
    const options = Array.from(owner, i => new Set([i]));
    if (size !== count || edges.reduce((sum, row) => sum + row.length, 0) === count) return { size, options };
    // Walk only actual alternatives. All unmatched tracks share pass -1.
    const used = new Uint8Array(edges.length);
    for (const i of owner) used[i] = 1;
    const reached = new Int32Array(edges.length).fill(-2);
    function visit(i: number, pass: number) {
      if (reached[i] === pass || reached[i] === -1) return;
      reached[i] = pass;
      for (const j of edges[i]!) {
        if (pass === -1 || owner[j] === pass) options[j]!.add(i);
        visit(owner[j]!, pass);
      }
    }
    for (let i = 0; i < edges.length; i++) if (!used[i]) visit(i, -1);
    for (const i of owner) visit(i, i);
    return { size, options };
  }

  function matchAll(things: Seen[], next: boolean): Map<Seen, Track> {
    const matched = new Map<Seen, Track>();
    if (things.length === latest.length && things.every((thing, i) => inOrder(thing, latest[i]!.thing) === 0)) {
      const same = new Map(things.flatMap((thing, i) => { const { track } = latest[i]!; return track ? [[thing, track] as const] : []; }));
      if (next) {
        // Only a closed permutation of predicted landings can exchange
        // places in an otherwise identical picture.
        const lands = new Map<Track, Seen>();
        for (const track of same.values()) {
          const one = landing(track, things);
          if (one) lands.set(track, one);
        }
        for (const [start, track] of [...same]) {
          let at = lands.get(track);
          for (let n = 0; at && at !== start && n < lands.size; n++) at = lands.get(same.get(at)!);
          if (at === start) matched.set(lands.get(track)!, track);
        }
        for (const [one, track] of matched) same.set(one, track);
        // A measured path can arrive at an unchanged box. An inferred row
        // position is not an independent observation of another path.
        if (tracks.some(t => t.missed && !t.inferred && !t.layouts && t.step && !close(t.step, NONE, t.last, 2 * ERROR) && landing(t, things))) return solve(things);
        // A neighbour can arrive even when a partial picture repeats.
        for (const [one, t] of same) {
          if (t.layouts?.some(l => l.slots.some(s => s.missed && !close(l.cruise, NONE, s.box, 2 * ERROR) &&
              close(middle(moved(s.box, l.cruise)), middle(one.box), s.box, 4 * ERROR)))) return solve(things);
        }
        // Keep an inferred slot aligned when the rest of its row pauses.
        const visible = new Set(same.values());
        if (tracks.some(t => !visible.has(t) && t.inferred && t.rigid && t.cruise && t.row?.some(r => visible.has(r) && r.cruise &&
            close(r.cruise, t.cruise!, t.last, 1e-9)))) return solve(things);
      }
      return same;
    }
    return solve(things);
  }

  function landing(t: Track, here: Seen[]) {
    const at = moved(t.last, t.step ?? NONE, ageOf(t));
    const hits = here.filter(one => alike(t.kind, one.kind) && close(middle(at), middle(one.box), t.last, 4 * ERROR));
    if (hits.length < 2) return hits[0];
    // At a crossing two centres may be in the same error window. Only
    // an exact projected box (allowing float32 rounding) singles one out.
    const exact = hits.filter(one => overlap(at, one.box) >= 1 - 1e-5);
    return exact.length === 1 ? exact[0] : undefined;
  }

  function solve(things: Seen[]) {
    const old = tracks.filter(({ fresh }) => !fresh);
    const matched = new Map<Seen, Track>();
    if (things.length > 0 && things.length <= old.length && panTogether(old, things, matched)) return matched;
    // Connected components of tracks and their possible observations.
    const links = old.map(track => things.filter(one => alike(track.kind, one.kind) &&
      (fitPair(track, one) || track.layouts?.some(layout => layout.slots.some(slot =>
        reaches(layout, slot.box, one.box, ageOf(track)))))));

    const visited = new Set<Track>();
    for (const [i, first] of old.entries()) {
      if (!links[i]!.length || visited.has(first)) continue;
      const group = [first];
      const boxes = new Set(links[i]!);
      visited.add(first);
      for (const box of boxes) {
        old.forEach((track, k) => {
          if (visited.has(track)) return;
          // Even an entirely missed member constrains a translating row.
          const row = track.step && group.some(t => {
            if (t.row?.includes(track) || track.row?.includes(t)) return true;
            if (!t.step || !alike(t.kind, track.kind) || !close(t.step, track.step!, t.last, 4 * ERROR)) return false;
            if (t.cruise && track.cruise && close(t.cruise, track.cruise, t.last, 4 * ERROR) &&
                (Math.abs(t.cruise.x) > Math.abs(t.cruise.y)
                  ? Math.abs(t.last.y - track.last.y) <= 2 * ERROR * t.last.h
                  : Math.abs(t.last.x - track.last.x) <= 2 * ERROR * t.last.w)) return true;
            const x = t.step.x + track.step!.x, y = t.step.y + track.step!.y;
            return Math.abs((t.last.x - track.last.x) * y - (t.last.y - track.last.y) * x)
              < Math.hypot(y * t.last.w, x * t.last.h);
          });
          if (!row && !(first.layouts && first.layouts === track.layouts) && !links[k]!.includes(box)) return;
          visited.add(track);
          group.push(track);
          for (const other of links[k]!) boxes.add(other);
        });
      }
      const here = [...boxes];
      if (!first.layouts && group.length === 1 && here.length === 1) matched.set(here[0]!, first);
      else matchGroup(group, here, matched);
    }
    // A one-off change of kind can explain only a box with no same-kind match.
    const taken = new Set(matched.values());
    for (const [thing, track] of matchBest(things.filter(one => !matched.has(one)), old.filter(t => !taken.has(t) && tracks.includes(t)))) {
      matched.set(thing, track);
    }
    return matched;
  }

  /** Through a pause the direction of a tiny measured step is almost
   * arbitrary. Check the whole view before splitting it into paths, or a
   * missing member can be left behind when its neighbours start up again. */
  function panTogether(group: Track[], here: Seen[], matched: Map<Seen, Track>) {
    const first = group[0]!;
    if (group.length < 2 || !here.every(one => alike(first.kind, one.kind)) ||
        !group.every(t => t.inWhole && t.layouts === first.layouts && ageOf(t) === 1 && alike(first.kind, t.kind))) return false;
    // A shared layout already relates all the tracks. Rebuilding pairwise
    // links would check every slot again for each unrelated pair of boxes.
    if (first.layouts) return resolveLayouts(group, here, first.layouts, matched);
    const complete = group.length === here.length;
    const still = group.every(t => t.step && !t.cruise && close(t.step, NONE, t.last, 2 * ERROR));
    if (complete || still) {
      // A complete view determines the shift from its centroid. Take this
      // shortcut only for a bijection with no competing predicted paths.
      if (!group.every(t => close(t.step ?? NONE, first.step ?? NONE, t.last, 2 * ERROR))) return false;
      const shift = complete ? displacement(group, here) : NONE;
      const owners = new Set<Track>();
      for (const one of here) {
        const at = middle(one.box);
        let owner: Track | undefined;
        for (const t of group) {
          const box = t.last;
          if (Math.abs(box.x + shift.x + box.w / 2 - at.x) > 2 * ERROR * box.w ||
              Math.abs(box.y + shift.y + box.h / 2 - at.y) > 2 * ERROR * box.h) continue;
          if (owner || owners.has(t) || !fitPair(t, one)) return false;
          owner = t;
        }
        if (!owner) return false;
        owners.add(owner);
      }
      let j = 0;
      for (const t of owners) matched.set(here[j++]!, t);
      return true;
    }
    if (!first.step || !group.some(t => t.cruise) ||
        !group.every(t => t.step && close(t.step, first.step!, t.last, 4 * PAN_ERROR))) return false;
    let radius = Infinity;
    for (let i = 1; i < group.length; i++) {
      const a = middle(group[i]!.last);
      for (let j = 0; j < i; j++) {
        const b = middle(group[j]!.last);
        radius = Math.min(radius, Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 2);
      }
    }
    const speed = (p: Point) => Math.max(Math.abs(p.x), Math.abs(p.y));
    const separated = group.every(t => {
      const size = Math.max(t.last.w, t.last.h);
      return radius > (0.5 + 4 * ERROR) * size && speed(t.cruise ?? t.step!) + 2 * ERROR * size < radius;
    });
    const rigid = group.every(t => close(t.step!, first.step!, t.last, 1e-9));
    // A tightly packed row needs its measured direction. Let the usual
    // path checks handle exact projections and different cruising speeds.
    if (!separated && (rigid || !first.cruise ||
        !group.every(t => t.cruise && close(t.cruise, first.cruise!, t.last, 2 * ERROR)))) return false;
    // A rigid row can shake across the midpoint. Keep its measured
    // continuation when every detection still follows that prediction.
    if (rigid && speed(first.step) + 4 * SHAKE * Math.max(first.last.w, first.last.h) >= radius &&
        here.every(one => group.some(t => close(middle(moved(t.last, t.step!)), middle(one.box), t.last, 4 * SHAKE)))) return false;
    const slots = group.map(track => ({ box: track.last, track, missed: track.missed }));
    const cruise = meanCruise(group);
    return resolveLayouts(group, here, [{ slots, cruise, rigid: false, radius: separated ? radius : undefined }], matched);
  }

  function meanCruise(group: Track[]) {
    const cruise = { x: 0, y: 0 };
    for (const t of group) {
      const step = t.cruise ?? t.step!;
      cruise.x += step.x / group.length;
      cruise.y += step.y / group.length;
    }
    return cruise;
  }

  /** A common displacement lies within two centre errors of every measured
   * displacement. Enumerate every possible owner of a reference detection.
   * Intersect both axes so a noisy reference never decides the answer. */
  function translations(boxes: Box[], here: Seen[], allowed: (i: number, j: number) => boolean, error = 2 * ERROR) {
    const results = [];
    const dots = here.map(one => middle(one.box));
    const from = boxes.map(middle);
    // Even the outermost detections must land inside the translated
    // bounds of the old centres. This rejects whole rows of a grid at once.
    const padX = error * Math.max(...boxes.map(b => b.w));
    const padY = error * Math.max(...boxes.map(b => b.h));
    const minX = Math.max(...dots.map(p => p.x)) - Math.max(...from.map(p => p.x)) - padX;
    const maxX = Math.min(...dots.map(p => p.x)) - Math.min(...from.map(p => p.x)) + padX;
    const minY = Math.max(...dots.map(p => p.y)) - Math.max(...from.map(p => p.y)) - padY;
    const maxY = Math.min(...dots.map(p => p.y)) - Math.min(...from.map(p => p.y)) + padY;
    for (const [i, ref] of from.entries()) {
      const dx = dots[0]!.x - ref.x, dy = dots[0]!.y - ref.y;
      if (dx + padX < minX || dx - padX > maxX || dy + padY < minY || dy - padY > maxY || !allowed(i, 0)) continue;
      const edges = boxes.map((box, k) => {
        if (k === i) return [0];
        const row: number[] = [];
        for (let j = 1; j < dots.length; j++) {
          const p = dots[j]!;
          if (Math.abs(p.x - from[k]!.x - dx) <= error * (box.w + boxes[i]!.w) &&
              Math.abs(p.y - from[k]!.y - dy) <= error * (box.h + boxes[i]!.h) && allowed(k, j)) row.push(j);
        }
        return row;
      });
      const reading = possible(edges, here.length);
      if (reading.size !== here.length) continue;
      // Each pair constrains the shift to a rectangle. If several
      // assignments survive, every nonempty intersection has a lower
      // corner made from these bounds. Test those corners, not just the
      // assignment returned by the first augmenting path.
      const ranges = boxes.map((box, k) => edges[k]!.flatMap(j => {
        if (!reading.options[j]!.has(k)) return [];
        const x = dots[j]!.x - from[k]!.x, y = dots[j]!.y - from[k]!.y;
        return [{ j, left: x - error * box.w, right: x + error * box.w,
          top: y - error * box.h, bottom: y + error * box.h }];
      }));
      const all = ranges.flat();
      const left = Math.max(...all.map(r => r.left)), right = Math.min(...all.map(r => r.right));
      const top = Math.max(...all.map(r => r.top)), bottom = Math.min(...all.map(r => r.bottom));
      if (left <= right && top <= bottom) {
        results.push({ ...reading, shift: { x: (left + right) / 2, y: (top + bottom) / 2 } });
      } else if (all.length > here.length) {
        for (const x of new Set(all.map(r => r.left))) {
          for (const y of new Set(all.map(r => r.top))) {
            const at = ranges.map(row => row.flatMap(r =>
              x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? [r.j] : []));
            const fit = possible(at, here.length);
            if (fit.size === here.length) results.push({ ...fit, shift: { x, y } });
          }
        }
      }
    }
    return results;
  }

  function matchGroup(group: Track[], here: Seen[], matched: Map<Seen, Track>) {
    const first = group[0]!;
    const layouts = first.layouts;
    if (layouts && group.every(t => t.layouts === layouts) && resolveLayouts(group, here, layouts, matched)) return;
    if (group.length === here.length) {
      const ahead = group.map(t => landing(t, here));
      if (!ahead.includes(undefined) && new Set(ahead).size === here.length) {
        ahead.forEach((one, i) => matched.set(one!, group[i]!));
        return;
      }
      // If the whole group fits where it stood, none has to trade places.
      const still = group.map(t => here.flatMap((one, j) => close(middle(t.last), middle(one.box), t.last, 2 * ERROR) ? [j] : []));
      const stayed = assign(still, here.length);
      if (stayed.every(i => i >= 0)) {
        stayed.forEach((i, j) => matched.set(here[j]!, group[i]!));
        return;
      }
    }
    const together = group.every(t => group.every(other =>
      close(t.step ?? NONE, other.step ?? NONE, t.last, 4 * ERROR)));
    // When nothing is missing, two sightings per path tell us how to pass
    // through a crossing. The positions can repeat even when the ids move.
    if (group.length === here.length && together && group.every(t => ageOf(t) === ageOf(first))) {
      const shift = displacement(group, here);
      // A whole row has one translation even when it stopped between looks.
      const edges = group.map(t => here.flatMap((one, j) =>
        close(middle(moved(t.last, shift)), middle(one.box), t.last, 2 * ERROR) && fitPair(t, one) ? [j] : []));
      const owners = assign(edges, here.length);
      if (owners.every(i => i >= 0)) {
        owners.forEach((i, j) => matched.set(here[j]!, group[i]!));
        return;
      }
    }
    if (group.length === here.length && together && group.some(t => t.inferred)) {
      const fits = translations(group.map(t => t.last), here, (i, j) => !!fitPair(group[i]!, here[j]!), 4 * ERROR);
      if (fits.length === 1 && fits[0]!.options.every(o => o.size === 1)) {
        fits[0]!.options.forEach((o, j) => matched.set(here[j]!, group[[...o][0]!]!));
        return;
      }
    }
    if (group.length > here.length && group.every(t => t.inWhole)) {
      const longest = Math.max(...group.map(ageOf));
      // A rigid row gives a shared reference for a stop. An isolated
      // observation has two noisy ends, as does each measured step.
      const row = together && group.every(t => t.step && !close(t.step, NONE, t.last, 2 * ERROR));
      const inferred = together ? Math.max(...group.map(t => t.inferred ?? 0)) : 0;
      // Carrying an unseen slot can only bound the displacement. Keep the
      // prior measured step as well when the row has changed speed.
      const variation = together ? Math.max(...group.map(t => t.previousStep && t.step
        ? distance(t.step, t.previousStep) / t.last.w : Infinity)) : 0;
      const rigid = group.every(t => t.rigid !== false && t.step && close(t.step, first.step ?? NONE, t.last, 1e-9)
        && (!t.cruise || parallel(t.step, t.cruise)) && (!t.inferred || t.rigid));
      // A pause may already have happened in a complete picture. Average
      // only velocities that agree within the two measured differences.
      const paces = group.flatMap(t => t.cruise ?? []);
      const cruise = paces.length === group.length &&
        paces.every(a => paces.every(b => close(a, b, first.last, 4 * ERROR)))
        ? meanCruise(group) : undefined;
      const paused = group.every(t => t.step && close(t.step, NONE, t.last, 1e-9));
      // A common measured pan with one omission still has the shared
      // reference above. Otherwise compare whole translations immediately.
      if (cruise && together && group.every(t => t.step && ageOf(t) === longest) &&
          (paused || longest > 1 || !rigid || group.length - here.length > 1)) {
        const slots = group.map(track => ({ box: track.last, track, missed: track.missed - longest + 1 }));
        if (resolveLayouts(group, here, [{ slots, cruise, rigid, step: variation > 1e-9 ? NONE : undefined }], matched)) return;
      }
      const drift = row ? Math.max(...here.map(one =>
        Math.min(...group.map(t => distance(middle(t.last), middle(one.box)) / t.last.w)))) : 0;
      // If the apparent stop itself drifts farther than the measured
      // variation, check the preceding step too. Neither reading gets a vote
      // based on confidence, speed, input order or which id was drawn.
      const checkPrior = row && (inferred > 0 || (drift > variation && drift + variation > ERROR));
      const extra = variation > ERROR ? ERROR * Math.max(1, 2 * inferred) : 0;
      const readings: ReturnType<typeof possible>[] = [];
      // A row stops at the same time. Independent paths can stop separately.
      for (let stopped = 0; stopped <= (together ? longest : 0); stopped++) {
        const edges = group.map(t => here.flatMap((one, j) => {
          const age = ageOf(t);
          // Before a second sighting there is no measured direction. A
          // one-width jump is still possible even if another box stayed put.
          if (!t.step && group.every(other => other.boxed && !other.step && !other.missed) && close(middle(t.last), middle(one.box), t.last, 1)) return [j];
          for (let k = together ? Math.max(0, age - stopped) : 0; k <= age; k++) {
            const prediction = moved(t.last, t.step ?? NONE, k);
            const error = row && !k ? ERROR : 2 * ERROR * (1 + k / t.interval) + (k ? extra : 0);
            if (close(middle(prediction), middle(one.box), t.last, error)) return [j];
            if (checkPrior && k && t.previousStep && close(middle(moved(t.last, t.previousStep, k)), middle(one.box), t.last, 4 * ERROR + Math.min(drift, ERROR))) return [j];
            if (together) break;
          }
          return [];
        }));
        readings.push(possible(edges, here.length));
      }
      // A rigid camera pan moves every centre by the same amount. In
      // addition to localisation error, shared shake of +/-7% per frame
      // (rule 30) can change consecutive differences by four times that.
      if (rigid && row && variation > 1e-9 && longest === 1 && drift > 2 * ERROR) {
        const pan = group.map(t => here.flatMap((one, j) =>
          close(middle(moved(t.last, t.step!)), middle(one.box), t.last, 4 * SHAKE) ? [j] : []));
        readings.push(possible(pan, here.length));
      }
      const unknown = !readings.some(r => r.size === here.length);
      // No prediction accounts for the picture, or the only evidence
      // for that pace comes from carrying a slot through a speed change.
      // Compare ALL complete translations on the same time interval.
      const uncertainPace = inferred && !rigid && variation > 4 * ERROR;
      if ((unknown || uncertainPace) && together && group.every(t => t.step && ageOf(t) === longest)) {
        for (const reading of translations(group.map(t => t.last), here, (i, j) => !!fitPair(group[i]!, here[j]!))) {
          readings.push(reading);
        }
      }
      // A stop with independent endpoint errors can compete even when
      // continuation fits exactly.
      if (row && !rigid && readings[0]!.size === here.length) {
        const stopped = group.map(t => here.flatMap((one, j) => close(middle(t.last), middle(one.box), t.last, 2 * ERROR) ? [j] : []));
        readings.push(possible(stopped, here.length));
      }
      const best = Math.max(...readings.map(r => r.size));
      if (best === here.length) {
        const disputed = new Set<Track>();
        const replace: Seen[] = [];
        here.forEach((one, j) => {
          const options = new Set(readings.filter(r => r.size === best).flatMap(r => [...r.options[j]!]));
          const candidates = [...options].map(i => group[i]!);
          if (candidates.length === 1) matched.set(one, candidates[0]!);
          else {
            replace.push(one);
            for (const t of candidates) disputed.add(t);
          }
        });
        if (!disputed.size && together) carry(group, here, matched, rigid);
        if (disputed.size) {
          tracks = tracks.filter(t => !disputed.has(t));
          for (const one of replace) {
            const show = isShown(one) || [...disputed].some(t => t.boxed);
            const track = add(one, false, undefined, !show);
            matched.set(one, track);
          }
          if (together) {
            // Preserve each common displacement, including the blank slots.
            const layouts: Layout[] = [];
            for (const r of readings) {
              if (r.size !== best || r.options.some(o => o.size !== 1)) continue;
              const owners = r.options.map(o => [...o][0]!);
              const by = displacement(owners.map(i => group[i]!), here);
              const slots = group.map((t, i) => {
                const j = owners.indexOf(i);
                const track = j < 0 ? (disputed.has(t) ? undefined : t) : matched.get(here[j]!);
                return { box: moved(t.last, by), track, missed: j < 0 ? t.missed + 1 : 0 };
              });
              const pace = cruise ?? first.step ?? NONE;
              const pan = rigid && alongPan(group.map(t => t.last), here, r.options, by, pace);
              layouts.push({ slots, rigid: pan, step: variation > 1e-9 ? by : undefined, cruise: pace });
            }
            for (const layout of layouts) for (const slot of layout.slots) if (slot.track) slot.track.layouts = layouts;
          }
        }
        return;
      }
    }
    for (const [one, t] of matchBest(here, group)) matched.set(one, t);
    if (together && group.length > here.length) carry(group, here, matched);
  }

  /** Match the row including its anonymous slots. A newly visible end
   * distinguishes a row that kept going from one that had already stopped.
   * Compare the surviving layouts by public id, never by slot index. */
  function resolveLayouts(group: Track[], here: Seen[], layouts: Layout[], matched: Map<Seen, Track>) {
    const elapsed = Math.min(...group.map(ageOf));
    const readings: { layout: Layout; options: Set<number>[]; shift: Point; fits: boolean }[] = [];
    for (const layout of layouts) {
      const { slots, step } = layout;
      // A steady row keeps its measured speed through the gap. For
      // a varying pan the last common movement bounds the next one,
      // except at a pause where we still need the pre-gap speed.
      if (here.length > slots.length) continue;
      const boxes = slots.map(s => s.box);
      const tolerance = layout.radius ? PAN_ERROR : ERROR;
      for (const { options, shift } of translations(boxes, here, () => true, 2 * tolerance)) {
        const rigid = layout.rigid && alongPan(boxes, here, options, shift, layout.cruise);
        const cruise = rigid && step && !close(step, NONE, slots[0]!.box, 1e-9) ? step : layout.cruise;
        const inferred = slots.filter(s => !s.missed).length !== here.length ||
          options.some(o => [...o].some(i => slots[i]!.missed));
        const error = rigid ? 2 * ERROR : (inferred ? 4 : 2) * ERROR;
        // All shifts between stopping and continuing count equally.
        // With independent errors an uneven jump of one box can fit too.
        const short = layout.radius !== undefined && Math.max(Math.abs(shift.x), Math.abs(shift.y)) < layout.radius &&
          here.every(({ box }) => close(shift, NONE, box, 1));
        const fits = short || here.every(({ box }) => {
          const within = (by: number, pace: number, size: number) => {
            const along = pace < 0 ? -by : by;
            return along >= -error * size &&
              (along <= elapsed * Math.abs(pace) + (rigid ? 4 * ERROR : error + 2 * ERROR * elapsed) * size ||
               (!rigid && along <= (elapsed + error) * size));
          };
          return within(shift.x, cruise.x, box.w) && within(shift.y, cruise.y, box.h);
        });
        // From an anonymous position allow a jump of one box plus the
        // uncertainty of the two observed and two inferred ends.
        if (fits || here.every(({ box }) => close(shift, NONE, box, elapsed * (1 + 6 * ERROR)))) {
          readings.push({ layout: rigid === layout.rigid ? layout : { ...layout, rigid }, options, shift, fits });
        }
      }
    }
    if (!readings.length) return false;
    const fitting = readings.filter(r => r.fits);
    const viable = fitting.length ? fitting : readings;
    const active = new Set(group);
    const uncertain = new Set<Track>();
    const motion = { x: 0, y: 0 };
    for (const { shift } of viable) {
      motion.x += shift.x / viable.length;
      motion.y += shift.y / viable.length;
    }
    // Motion is only for display and the next full row. Each partial
    // reading below keeps its own shift, including the anonymous slots.
    const pace = { x: motion.x / elapsed, y: motion.y / elapsed };
    // Only an agreed shift can establish a new direction. Averaging
    // competing readings must not turn a pause into a measured reversal.
    const cruise = viable.length === 1 && layouts[0]!.radius && !close(pace, NONE, here[0]!.box, 4 * ERROR)
      ? pace : layouts[0]!.cruise;
    const carried = { step: pace, cruise, rigid: viable.length === 1 && viable[0]!.layout.rigid };
    const visible = new Set<Track>();
    for (const [j, one] of here.entries()) {
      const owners = new Set(viable.flatMap(r => [...r.options[j]!].map(i => {
        const track = r.layout.slots[i]!.track;
        return track && active.has(track) ? track : undefined;
      })));
      if (owners.size > 1) for (const t of owners) if (t) uncertain.add(t);
      const known = owners.size === 1 && [...owners][0];
      const track = known || add(one, false, undefined, !isShown(one) && ![...owners].some(t => t?.boxed));
      track.carried = { box: one.box, ...carried };
      matched.set(one, track);
      visible.add(track);
    }
    tracks = tracks.filter(t => !uncertain.has(t));
    for (const t of group) {
      t.layouts = undefined;
      if (!visible.has(t) && !uncertain.has(t)) t.carried = { box: moved(t.last, motion), ...carried };
    }
    // Keep distinct layouts until a complete view or the three-look
    // limit. A change of which member is absent must not move even a new id.
    const next: Layout[] = [];
    for (const { layout, options, shift } of viable) {
      if (layout.slots.length === here.length) continue;
      if (options.some(o => o.size > 1)) continue;
      const slots = layout.slots.map((slot, i) => {
        const j = options.findIndex(o => o.size === 1 && o.has(i));
        // Translate the last complete geometry as a unit. Re-anchoring
        // each detection separately would accumulate noise across misses.
        const retained = slot.track && active.has(slot.track) && !uncertain.has(slot.track) ? slot.track : undefined;
        const track = j < 0 ? retained : matched.get(here[j]!);
        return { box: moved(slot.box, shift), track, missed: j < 0 ? slot.missed + elapsed : 0 };
      });
      if (slots.some(s => s.missed > GAP)) continue;
      // Different histories can now imply the very same row.
      if (next.some(l => l.slots.every((s, i) => s.track === slots[i]!.track && s.missed === slots[i]!.missed &&
          close(s.box, slots[i]!.box, s.box, 1e-9)) && (!layout.rigid || !layout.step || (l.step && close(l.step, shift, slots[0]!.box, 1e-9))))) continue;
      next.push({ ...layout, slots, cruise: layout.radius ? cruise : layout.cruise, step: layout.step && shift });
    }
    if (next.length) for (const layout of next) {
      for (const slot of layout.slots) if (slot.track) slot.track.layouts = next;
    }
    return true;
  }

  // The difference of the two centroids is independent of detection order.
  function displacement(owners: Track[], here: Seen[]) {
    const shift = { x: 0, y: 0 };
    owners.forEach((t, i) => {
      const a = middle(t.last), b = middle(here[i]!.box);
      shift.x += (b.x - a.x) / owners.length;
      shift.y += (b.y - a.y) / owners.length;
    });
    return shift;
  }

  function carry(group: Track[], here: Seen[], matched: Map<Seen, Track>, rigid = false) {
    const seen = here.flatMap(one => matched.get(one) ?? []);
    if (seen.length !== here.length || !seen.every(t => t.step) || !group.every(t => ageOf(t) === 1)) return;
    const step = displacement(seen, here);
    if (!seen.every((t, i) => close(middle(moved(t.last, step)), middle(here[i]!.box), t.last, 4 * ERROR))) return;
    const found = new Set(matched.values());
    for (const t of group) if (!found.has(t)) t.carried = { box: moved(t.last, step), step, row: group, rigid };
  }

  function matchBest(things: Seen[], among: Track[]): Map<Seen, Track> {
    const matched = new Map<Seen, Track>();
    if (!among.length || !things.length) return matched;
    const rows = among.map(track => {
      const choices = things.map((one, j) => ({ j, fit: fitPair(track, one) })).filter(c => c.fit > 0).sort((a, b) => b.fit - a.fit);
      return { track, choices };
    }).sort((a, b) => (b.choices[0]?.fit ?? 0) - (a.choices[0]?.fit ?? 0));
    const owner = assign(rows.map(row => row.choices.map(c => c.j)), things.length);
    owner.forEach((i, j) => { if (i >= 0) matched.set(things[j]!, rows[i]!.track); });
    return matched;
  }

  /** A new thing, with a number unless it is only `faint`. `fresh` when a tap made it, and no look has seen it yet. */
  function add(one: Seen, fresh: boolean, holder?: Box, faint = false): Track {
    const { kind, sure, box } = one;
    const track: Track = { id: faint ? 0 : next++, kind, sure, now: sure, last: box, shown: box, pace: NONE, interval: 1, missed: 0, gone: 0, fresh, boxed: !fresh && !faint, picked: false, covered: false, unsure: isUnsure(one), holder, inWhole: !fresh, crowded: false };
    tracks.push(track);
    return track;
  }

  function take(track: Track, seen: Seen) {
    const [from, to] = [middle(track.last), middle(seen.box)];
    const steps = ageOf(track);
    const step = track.carried?.step ?? { x: (to.x - from.x) / steps, y: (to.y - from.y) / steps };
    if (track.carried?.cruise) track.cruise = track.carried.cruise;
    else if (track.inWhole && (steps === 1 || !track.cruise) && !close(step, NONE, track.last, 2 * ERROR)) track.cruise = step;
    // Seen twice, the difference is all we know. Only from the third time on there is something to smooth.
    track.pace = track.step ? { x: (track.pace.x + step.x) / 2, y: (track.pace.y + step.y) / 2 } : step;
    track.previousStep = track.step;
    track.step = step;
    track.interval = steps;
    // One odd answer does not change what a thing is. A surer one does, and an old one fades.
    const old = track.sure * 0.9;
    if (track.kind === seen.kind) track.sure = Math.max(old, seen.sure);
    else if (seen.sure >= old) [track.kind, track.sure] = [seen.kind, seen.sure];
    else track.sure = old;
    track.now = seen.sure;
    track.last = seen.box;
    track.shown = smooth(track.shown, seen.box);
    track.unsure = isUnsure(seen);

    track.row = undefined;
    track.rigid = track.carried?.rigid;
    track.inferred = 0;
    track.carried = undefined;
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
      pendingLook = undefined;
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
        if (track.carried) {
          track.shown = track.last = track.carried.box;
          track.previousStep = track.step;
          track.pace = track.step = track.carried.step;
          track.cruise = track.carried.cruise ?? track.cruise;
          track.interval = 1;
          track.row = track.carried.row;
          track.rigid = track.carried.rigid;
          track.inferred = track.missed;
          track.carried = undefined;
        }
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
    /** Whether it is one of the things with these numbers, or another answer for the same thing. */
    isOneOf(ids: ReadonlySet<number>, one: Seen, seen: Seen[]): boolean {
      // Checking whether a closer look is needed must not consume an id or
      // advance a layout. A tap may see a different subset of detections.
      const before = tracks;
      const number = next;
      const pending = tracks.map(t => ({ track: t, carried: t.carried, layouts: t.layouts }));
      tracks = tracks.slice();
      try {
        const matched = match(followed(seen));
        const itself = matched.get(one);
        return (!!itself && ids.has(itself.id)) || [...matched].some(([thing, track]) => ids.has(track.id) && overlap(thing.box, one.box) >= ONE);
      } finally {
        tracks = before;
        next = number;
        for (const { track, carried, layouts } of pending) {
          track.carried = carried;
          track.layouts = layouts;
        }
      }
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
      const beforeMatch = tracks;
      const matched = match(things);
      if (beforeMatch !== tracks) pendingLook = things.map(thing => ({ thing, track: matched.get(thing) }));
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
        const far = taken.has(track) || !fitPair(track, one) ? undefined : farFrom(track, one);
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
      pendingLook = undefined;
      taps = [];
    },
  };
}
