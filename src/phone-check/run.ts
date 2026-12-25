import type { Client } from "./client";
import { agreement, largestGap, percentile, updatesPerSecond } from "./numbers";
import reference from "./reference.json";

export const TEST_SECONDS = 30;
const TAP_EVERY = 2000;

export type Measured = { seconds: number[]; boxTimes: number[]; tapTimes: number[]; mostBoxes: number; camera: string; brokenPrints: number };

/** Finds boxes as fast as it can for 30 seconds, and pretends to tap every two seconds. */
export async function measure(client: Client, video: HTMLVideoElement, onSecond: (left: number) => void): Promise<Measured> {
  const arrivals: number[] = [];
  const boxTimes: number[] = [];
  const tapTimes: number[] = [];
  let mostBoxes = 0;
  let brokenPrints = 0;
  const start = performance.now();
  let nextTap = start + TAP_EVERY;
  let left = TEST_SECONDS;
  while (performance.now() - start < TEST_SECONDS * 1000) {
    const began = performance.now();
    if (began >= nextTap) {
      const print = await client.tap(await createImageBitmap(video));
      tapTimes.push(performance.now() - began);
      if (print.some((value) => !Number.isFinite(value))) brokenPrints += 1;
      nextTap += TAP_EVERY;
      continue;
    }
    mostBoxes = Math.max(mostBoxes, await client.boxes(await createImageBitmap(video)));
    const now = performance.now();
    arrivals.push(now);
    boxTimes.push(now - began);
    const remaining = Math.max(0, TEST_SECONDS - Math.floor((now - start) / 1000));
    if (remaining !== left) onSecond((left = remaining));
  }
  return { seconds: updatesPerSecond(arrivals, start, TEST_SECONDS), boxTimes, tapTimes, mostBoxes, brokenPrints, camera: `${video.videoWidth} x ${video.videoHeight}` };
}

const ms = (value: number) => `${Math.round(value)} ms`;

export function report(client: Client, workerError: string | undefined, m: Measured, device: string): string {
  const same = agreement(client.sample.fingerprint, reference.fingerprint);
  const gap = largestGap(client.sample.boxes, reference.boxes);
  return [
    `Box updates per second: ${percentile(m.seconds, 0.5)} (middle), ${Math.min(...m.seconds)} (worst). Goal: 10`,
    `Time per box update: ${ms(percentile(m.boxTimes, 0.5))} (middle), ${ms(percentile(m.boxTimes, 0.95))} (95%)`,
    `Fingerprint after a tap: ${ms(percentile(m.tapTimes, 0.5))} (middle), ${ms(percentile(m.tapTimes, 0.95))} (95%), ${m.tapTimes.length} taps. The database lookup is not included`,
    `Same fingerprint as the Mac: ${same > 0.999 ? "yes" : "NO"} (${same.toFixed(5)}). Broken fingerprints: ${m.brokenPrints}`,
    `Same boxes as the Mac: ${gap < 0.2 ? "yes" : "NO"} (largest difference ${gap.toFixed(3)})`,
    `Most things boxed at once: ${m.mostBoxes}`,
    `Loading: ${client.loaded.megabytes.toFixed(1)} MB in ${client.loaded.seconds.toFixed(1)} s`,
    `Runs in: ${client.where}${workerError ? ` (worker failed: ${workerError})` : ""}. Half precision: ${client.loaded.halfPrecision ? "yes" : "no"}. Camera: ${m.camera}`,
    `Device: ${device}`,
  ].join("\n");
}
