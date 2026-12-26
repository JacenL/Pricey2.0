import type { Download } from "../vision/numbers";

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

export { fingerprintWorks } from "@/catalogue/fingerprint";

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
