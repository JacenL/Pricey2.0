/** The value that `share` of the list is at or below. 0.5 is the median. */
export function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? NaN;
}

/** Box updates in each full second, from the times (in milliseconds) at which boxes arrived. */
export function updatesPerSecond(arrivals: number[], start: number, seconds: number): number[] {
  const counts = new Array<number>(seconds).fill(0);
  for (const time of arrivals) {
    const second = Math.floor((time - start) / 1000);
    if (second >= 0 && second < seconds) counts[second]! += 1;
  }
  return counts;
}

/** How sure the model is, then the middle, width and height of the box as shares of the picture. */
export type Box = [score: number, x: number, y: number, w: number, h: number];
export const BOX_ROWS = 300;

/**
 * How far the boxes are from the expected ones, in sureness and in place. Each expected box is compared with
 * the closest one found, because nearly equal boxes may swap places. A found box that is surer than the
 * expected list goes must be on that list too. NaN means something is broken.
 */
export function boxGap(found: Box[], expected: Box[]): { score: number; place: number } {
  if (found.length === 0 || expected.length === 0 || !found.flat().every(Number.isFinite)) return { score: NaN, place: NaN };
  const worst = { score: 0, place: 0 };
  const least = Math.min(...expected.map(([score]) => score)) + 0.2;
  const pairs: [Box, Box[]][] = [
    ...expected.map((want): [Box, Box[]] => [want, found]),
    ...found.filter(([score]) => score > least).map((box): [Box, Box[]] => [box, expected]),
  ];
  for (const [box, others] of pairs) {
    const gaps = others.map((other) => ({
      score: Math.abs(other[0] - box[0]),
      place: Math.max(...[1, 2, 3, 4].map((i) => Math.abs(other[i]! - box[i]!))),
    }));
    const closest = gaps.reduce((a, b) => (b.score + b.place * 10 < a.score + a.place * 10 ? b : a));
    worst.score = Math.max(worst.score, closest.score);
    worst.place = Math.max(worst.place, closest.place);
  }
  return worst;
}

/** A box needs visible area; touching an edge from outside is not enough. */
const drawable = ([, x, y, w, h]: Box) =>
  w > 0 && h > 0 &&
  x + w / 2 > 0 && x - w / 2 < 1 && y + h / 2 > 0 && y - h / 2 < 1;

/** Useless boxes: a wrong count, a missing number, a confident box that cannot be drawn, or the same answer in every row. */
export function boxesWork(boxes: Box[], count: number): boolean {
  return (
    boxes.length === count &&
    boxes.every((box) => box.length === 5 && box.every(Number.isFinite)) &&
    boxes.every((box) => box[0] <= 0 || drawable(box)) &&
    boxes.some((box) => box.some((value, i) => value !== boxes[0]![i]))
  );
}

/** A fingerprint of the wrong length, of nothing but zeros, or with a missing number, matches nothing. */
export function fingerprintWorks(print: number[], length: number): boolean {
  return print.length === length && print.every(Number.isFinite) && print.some((value) => Math.abs(value) > 1e-6);
}

/** One file: its size as sent, and how much really came over the network this time (0 when it was kept from before). */
export type Download = { url: string; size: number; sent: number };
type Timings = { getEntriesByType(type: string): object[] };

/** Everything a page or worker has loaded so far, the page itself included. */
export function downloads(timings: Timings): Download[] {
  return [...timings.getEntriesByType("navigation"), ...timings.getEntriesByType("resource")].map((entry) => {
    const { name = "", encodedBodySize = 0, transferSize = 0 } = entry as { name?: string; encodedBodySize?: number; transferSize?: number };
    return { url: name, size: encodedBodySize, sent: transferSize };
  });
}

/** Whether the browser told the size of each of these files. Safari gives 0 for files it kept from an earlier visit. */
export function sizesKnown(files: Download[], needed: string[]): boolean {
  return needed.every((part) => files.some(({ url, size }) => url.includes(part) && size > 0));
}

/** The size of every file once, plus whatever was really sent again. */
export function totalMegabytes(files: Download[]): number {
  const seen = new Set<string>();
  let bytes = 0;
  for (const { url, size, sent } of files) {
    bytes += seen.has(url) ? sent : size;
    seen.add(url);
  }
  return bytes / 1e6;
}

/** 1 means the two fingerprints point the same way. NaN means one of them is broken. */
export function agreement(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return NaN;
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i]!, b[i]!];
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return dot / Math.sqrt(aa * bb);
}
