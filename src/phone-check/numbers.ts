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

/**
 * How far the boxes are from the expected ones, in sureness and in place. Each expected box is compared with
 * the closest one found, because nearly equal boxes may swap places. NaN means something is broken.
 */
export function boxGap(found: Box[], expected: Box[]): { score: number; place: number } {
  if (found.length === 0 || expected.length === 0 || !found.flat().every(Number.isFinite)) return { score: NaN, place: NaN };
  const worst = { score: 0, place: 0 };
  for (const want of expected) {
    const gaps = found.map((box) => ({
      score: Math.abs(box[0] - want[0]),
      place: Math.max(...[1, 2, 3, 4].map((i) => Math.abs(box[i]! - want[i]!))),
    }));
    const closest = gaps.reduce((a, b) => (b.score + b.place * 10 < a.score + a.place * 10 ? b : a));
    worst.score = Math.max(worst.score, closest.score);
    worst.place = Math.max(worst.place, closest.place);
  }
  return worst;
}

type Timings = { getEntriesByType(type: string): object[] };

/** Everything a page or worker has downloaded so far, in megabytes as sent, the page itself included. */
export function megabytesDownloaded(timings: Timings): number {
  const entries = [...timings.getEntriesByType("navigation"), ...timings.getEntriesByType("resource")];
  return entries.reduce((sum, entry) => sum + ("encodedBodySize" in entry ? Number(entry.encodedBodySize) : 0), 0) / 1e6;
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
