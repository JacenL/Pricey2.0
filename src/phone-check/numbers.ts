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

/** The largest difference between two lists. NaN means they cannot be compared. */
export function largestGap(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return NaN;
  return a.reduce((gap, value, i) => Math.max(gap, Math.abs(value - b[i]!)), 0);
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
