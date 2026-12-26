import type { Box, Point, Thing } from "@/vision";

/** Where things are on the screen, and the lines around them. Only numbers in, only numbers and SVG paths out. */

export type Size = { width: number; height: number };

const between = (least: number, value: number, most: number) => Math.min(most, Math.max(least, value));
const holds = ({ x, y, w, h }: Box, at: Point) => at.x >= x && at.x <= x + w && at.y >= y && at.y <= y + h;

/** Where the whole picture lies, in pixels. The camera fills the screen ("cover"), a photo is shown whole ("contain"). */
export function lay(picture: Size, screen: Size, how: "cover" | "contain"): Box {
  if (!picture.width || !picture.height) return { x: 0, y: 0, w: screen.width, h: screen.height };
  const scales = [screen.width / picture.width, screen.height / picture.height];
  const scale = how === "cover" ? Math.max(...scales) : Math.min(...scales);
  const [w, h] = [picture.width * scale, picture.height * scale];
  return { x: (screen.width - w) / 2, y: (screen.height - h) / 2, w, h };
}

/** From shares of the picture to pixels. */
export const onScreen = (box: Box, picture: Box): Box => ({ x: picture.x + box.x * picture.w, y: picture.y + box.y * picture.h, w: box.w * picture.w, h: box.h * picture.h });
/** From pixels to shares of the picture. */
export const inPicture = (at: Point, picture: Box): Point => ({ x: (at.x - picture.x) / picture.w, y: (at.y - picture.y) / picture.h });

/** Things of which people see at least a third. The camera sees more than fits on the screen. */
export function inView(things: Thing[], picture: Box, screen: Size): Thing[] {
  return things.filter(({ box }) => {
    const { x, y, w, h } = onScreen(box, picture);
    const seen = Math.max(0, Math.min(x + w, screen.width) - Math.max(x, 0)) * Math.max(0, Math.min(y + h, screen.height) - Math.max(y, 0));
    return seen > 0 && seen >= (w * h) / 3;
  });
}

/** Half of the 44 points a finger needs. */
const REACH = 22;

/** What a finger at `at` (in pixels) means. Beside a small thing it still counts, and moves into its box. Null is outside the picture. */
export function aim(things: Thing[], at: Point, picture: Box): { at: Point; thing: Thing | null } | null {
  const spot = inPicture(at, picture);
  if (!holds({ x: 0, y: 0, w: 1, h: 1 }, spot)) return null;
  const area = ({ box }: Thing) => box.w * box.h;
  const hit = things.filter(({ box }) => holds(box, spot)).sort((a, b) => area(a) - area(b))[0];
  if (hit) return { at: spot, thing: hit };
  const near = things.map((thing) => {
    const box = onScreen(thing.box, picture);
    const edge = { x: between(box.x, at.x, box.x + box.w), y: between(box.y, at.y, box.y + box.h) };
    // Only for things smaller than a finger. Beside a large thing, people mean something else.
    const [reachX, reachY] = [Math.max(0, REACH - box.w / 2), Math.max(0, REACH - box.h / 2)];
    const ok = Math.abs(edge.x - at.x) <= reachX && Math.abs(edge.y - at.y) <= reachY;
    return { thing, ok, away: Math.hypot(edge.x - at.x, edge.y - at.y), middle: { x: thing.box.x + thing.box.w / 2, y: thing.box.y + thing.box.h / 2 } };
  }).filter(({ ok }) => ok).sort((a, b) => a.away - b.away)[0];
  return near ? { at: near.middle, thing: near.thing } : { at: spot, thing: null };
}

/** The part of the way an outline goes in this many milliseconds. New boxes come about every 100. */
const PACE = 55;
export function glide(from: Box, to: Box, ms: number): Box {
  const part = 1 - Math.exp(-Math.max(0, ms) / PACE);
  const step = (a: number, b: number) => (Math.abs(b - a) < 0.0002 ? b : a + (b - a) * part);
  return { x: step(from.x, to.x), y: step(from.y, to.y), w: step(from.w, to.w), h: step(from.h, to.h) };
}

/** How far the picture moves up, so that the tapped thing (in pixels) is not behind the paper. Its top stays in view. */
export function lift(thing: Box, height: number, paper: number): number {
  const room = 20;
  const wanted = thing.y + thing.h + room - (height - paper);
  return Math.round(Math.max(0, Math.min(wanted, paper, thing.y - room)));
}

/** Always the same numbers for the same seed, from -1 to 1. */
function hand(seed: number): () => number {
  let state = Math.imul(Math.abs(Math.round(seed)) + 1, 0x9e3779b1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mix = Math.imul(state ^ (state >>> 15), state | 1);
    mix ^= mix + Math.imul(mix ^ (mix >>> 7), mix | 61);
    return ((mix ^ (mix >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

/**
 * A line around a box, as if drawn in one go by hand: sides that bend a little, corners that miss a little, and an end
 * that runs past the start. The number of the thing decides how, so the same thing keeps the same line.
 */
export function drawn({ x, y, w, h }: Box, seed: number): string {
  const random = hand(seed);
  const small = Math.min(w, h);
  const slip = between(0.5, small * 0.03, 5);
  const turn = between(1, small * 0.06, 7);
  const [left, top, right, bottom] = [x, y, x + w, y + h];
  const corners = ([[left, top], [right, top], [right, bottom], [left, bottom]] as const).map(([cx, cy]) => ({ x: cx + random() * slip, y: cy + random() * slip }));
  const bends = corners.map(() => [random(), random()] as const);
  const [a, b, c, d] = corners as [Point, Point, Point, Point];
  const runs = 6 + 4 * Math.abs(random());
  const end = { x: a.x + random() * slip, y: a.y - runs };
  const n = (value: number) => value.toFixed(1);
  const at = (point: Point) => `${n(point.x)} ${n(point.y)}`;
  const towards = (from: Point, to: Point, by: number) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: from.x + ((to.x - from.x) / length) * by, y: from.y + ((to.y - from.y) / length) * by };
  };
  /** One side. It bends across its own direction, more when it is long. */
  function side(from: Point, to: Point, [first, second]: readonly [number, number]): string {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const bend = Math.min(0.02, 5 / (Math.hypot(dx, dy) || 1));
    const via = (share: number, by: number) => ({ x: from.x + dx * share - dy * bend * by, y: from.y + dy * share + dx * bend * by });
    return `C${at(via(0.33, first))} ${at(via(0.67, second))} ${at(to)}`;
  }
  const first = { x: a.x - runs, y: a.y + random() * slip };
  const path = [`M${at(first)}`, side(first, towards(b, a, turn), bends[0]!)];
  for (const [corner, after, bend] of [[b, c, bends[1]!], [c, d, bends[2]!]] as const) {
    const out = towards(corner, after, turn);
    path.push(`Q${at(corner)} ${at(out)}`, side(out, towards(after, corner, turn), bend));
  }
  const out = towards(d, a, turn);
  path.push(`Q${at(d)} ${at(out)}`, side(out, end, bends[3]!));
  return path.join("");
}
