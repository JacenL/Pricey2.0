import type { Camera } from "./camera";
import type { Client } from "./client";
import { agreement, boxGap, fingerprintWorks, percentile, updatesPerSecond } from "./numbers";
import type { Box } from "./numbers";
import reference from "./reference.json";

export const TEST_SECONDS = 30;
const TAP_EVERY = 2000;

export type Measured = { seconds: number[]; boxTimes: number[]; tapTimes: number[]; mostBoxes: number; withBoxes: number; camera: string; brokenPrints: number; brokenBoxes: number };

/** Finds boxes as fast as it can for 30 seconds, and pretends to tap every two seconds. */
export async function measure(client: Client, camera: Camera, onSecond: (left: number) => void): Promise<Measured> {
  const arrivals: number[] = [];
  const boxTimes: number[] = [];
  const tapTimes: number[] = [];
  let mostBoxes = 0;
  let withBoxes = 0;
  let brokenPrints = 0;
  let brokenBoxes = 0;
  const before = camera.delivered();
  const start = performance.now();
  let nextTap = start + TAP_EVERY;
  let left = TEST_SECONDS;
  const end = start + TEST_SECONDS * 1000;
  for (;;) {
    const began = performance.now();
    // A tap that came before the end still counts when its answer arrives late.
    if (nextTap <= began && nextTap < end) {
      const print = await client.tap(await camera.currentPicture());
      // From the moment of the tap, so waiting for the boxes to finish counts too.
      if (fingerprintWorks(print, reference.fingerprint.length)) tapTimes.push(performance.now() - nextTap);
      else brokenPrints += 1;
      nextTap += TAP_EVERY;
      continue;
    }
    if (began >= end) break;
    const found = await client.boxes(await camera.nextPicture());
    const now = performance.now();
    if (found === null) {
      brokenBoxes += 1;
    } else {
      mostBoxes = Math.max(mostBoxes, found);
      if (found > 0) withBoxes += 1;
      arrivals.push(now);
      boxTimes.push(now - began);
    }
    const remaining = Math.max(0, TEST_SECONDS - Math.floor((now - start) / 1000));
    if (remaining !== left) onSecond((left = remaining));
  }
  const pictures = (camera.delivered() - before) / ((performance.now() - start) / 1000);
  return {
    seconds: updatesPerSecond(arrivals, start, TEST_SECONDS),
    boxTimes,
    tapTimes,
    mostBoxes,
    withBoxes: arrivals.length ? withBoxes / arrivals.length : 0,
    brokenPrints,
    brokenBoxes,
    camera: `${camera.size}, ${pictures.toFixed(0)} pictures a second`,
  };
}

const ms = (value: number) => (Number.isFinite(value) ? `${Math.round(value)} ms` : "not measured");

/** The share of pictures that need a box before the speed counts as proof that boxes keep up. */
const ENOUGH = 0.8;

export function report(client: Client, workerError: string | undefined, m: Measured, device: string): string {
  const same = agreement(client.sample.fingerprint, reference.fingerprint);
  const gap = boxGap(client.sample.boxes, reference.boxes as Box[]);
  return [
    m.withBoxes >= ENOUGH
      ? `Box updates per second: ${percentile(m.seconds, 0.5)} (middle), ${Math.min(...m.seconds)} (worst). Goal: 10`
      : `Box updates: NOT PROVEN, too few pictures had a box. Try again with more things in view. The model itself ran ${percentile(m.seconds, 0.5)} times a second`,
    `Time per box update, waiting for the camera included: ${ms(percentile(m.boxTimes, 0.5))} (middle), ${ms(percentile(m.boxTimes, 0.95))} (95%)`,
    `From tap to fingerprint, waiting included: ${ms(percentile(m.tapTimes, 0.5))} (middle), ${ms(percentile(m.tapTimes, 0.95))} (95%), ${m.tapTimes.length} taps. The database lookup is not included`,
    `Same fingerprint as the Mac: ${same > 0.999 ? "yes" : "NO"} (${same.toFixed(5)})`,
    `Same boxes as the Mac: ${gap.score < 0.2 && gap.place < 0.02 ? "yes" : "NO"} (largest difference: sureness ${gap.score.toFixed(3)}, place ${gap.place.toFixed(4)})`,
    `Useless answers, not counted above: ${m.brokenBoxes} box updates, ${m.brokenPrints} fingerprints`,
    `Pictures with at least one box: ${Math.round(m.withBoxes * 100)}%. Most at once: ${m.mostBoxes}`,
    `Loading: ${client.megabytes.toFixed(1)} MB in all, page included, in ${client.seconds.toFixed(1)} s`,
    `Runs in: ${client.where}${workerError ? ` (worker failed: ${workerError})` : ""}. Half precision: ${client.halfPrecision ? "yes" : "no"}. Camera: ${m.camera}`,
    `Device: ${device}`,
  ].join("\n");
}
