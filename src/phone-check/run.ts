import type { Camera } from "../vision/camera";
import { agreement, BOX_ROWS, boxesWork, boxGap, type ModelBox } from "../vision/numbers";
import reference from "../vision/reference.json";
import type { Client } from "./client";
import { fingerprintWorks, percentile, updatesPerSecond } from "./numbers";

export const TEST_SECONDS = 30;
const TAP_EVERY = 2000;

export type Measured = { seconds: number[]; modelSeconds: number[]; boxTimes: number[]; tapTimes: number[]; mostBoxes: number; withBoxes: number; camera: string; brokenPrints: number; brokenBoxes: number; };

/** Finds boxes as fast as it can for 30 seconds, and pretends to tap every two seconds. */
export async function measure(client: Client, camera: Camera, onSecond: (left: number) => void): Promise<Measured> {
  const arrivals: number[] = [];
  const runs: number[] = [];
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
      try {
        const print = await client.tap(await camera.currentPicture());
        // From the moment of the tap, so waiting for the boxes to finish counts too.
        if (fingerprintWorks(print, reference.fingerprint.length)) tapTimes.push(performance.now() - nextTap);
        else brokenPrints += 1;
      } catch (error) {
        if (performance.now() < end) throw error;
        brokenPrints += 1;
      }
      nextTap += TAP_EVERY;
      continue;
    }
    if (began >= end) break;
    let found;
    try {
      const frame = await camera.nextPicture();
      // Waiting for the camera may have crossed a tap or the end. Check before starting more work.
      if (performance.now() >= end || performance.now() >= nextTap) {
        frame.close();
        continue;
      }
      found = await client.boxes(frame);
    } catch (error) {
      if (performance.now() < end) throw error;
      continue;
    }
    const now = performance.now();
    boxTimes.push(now - began);
    // An answer after the end counts for neither the speed nor the share of pictures with a box.
    if (now >= end) continue;
    runs.push(now);
    if (found === null) {
      brokenBoxes += 1;
    } else {
      mostBoxes = Math.max(mostBoxes, found);
      if (found > 0) {
        withBoxes += 1;
        arrivals.push(now);
      }
    }
    const remaining = Math.max(0, TEST_SECONDS - Math.floor((now - start) / 1000));
    if (remaining !== left) onSecond((left = remaining));
  }
  const pictures = (camera.delivered() - before) / ((performance.now() - start) / 1000);
  return {
    seconds: updatesPerSecond(arrivals, start, TEST_SECONDS),
    modelSeconds: updatesPerSecond(runs, start, TEST_SECONDS),
    boxTimes,
    tapTimes,
    mostBoxes,
    withBoxes: runs.length ? withBoxes / runs.length : 0,
    brokenPrints,
    brokenBoxes,
    camera: `${camera.size}, ${pictures.toFixed(0)} pictures a second`,
  };
}

const ms = (value: number) => (Number.isFinite(value) ? `${Math.round(value)} ms` : "not measured");

/** The share of pictures that need a box before the speed counts as proof that boxes keep up. */
const ENOUGH = 0.8;
const rate = (seconds: number[]) => seconds.length ? `${percentile(seconds, 0.5)} (middle), ${Math.min(...seconds)} (worst)` : "not measured";

export function report(client: Client, m: Measured, ended: string | undefined, device: string): string {
  const same = fingerprintWorks(client.sample.fingerprint, reference.fingerprint.length)
    ? agreement(client.sample.fingerprint, reference.fingerprint) : NaN;
  const gap = boxesWork(client.sample.boxes, BOX_ROWS)
    ? boxGap(client.sample.boxes, reference.boxes as ModelBox[]) : { score: NaN, place: NaN };
  const proven = m.seconds.length > 0 && m.mostBoxes > 0 && m.withBoxes >= ENOUGH;
  return [
    `Box updates per second: ${rate(m.seconds)}. ${proven ? "Goal: 10" : "NOT PROVEN, too few pictures had a box. Try again with more things in view."}`,
    `Box model runs per second: ${rate(m.modelSeconds)}`,
    `Time per box model run, waiting for the camera included: ${ms(percentile(m.boxTimes, 0.5))} (middle), ${ms(percentile(m.boxTimes, 0.95))} (95%)`,
    `From tap to fingerprint, waiting included: ${ms(percentile(m.tapTimes, 0.5))} (middle), ${ms(percentile(m.tapTimes, 0.95))} (95%), ${m.tapTimes.length} taps. The database lookup is not included`,
    `Same fingerprint as the Mac: ${same > 0.999 ? "yes" : "NO"} (${Number.isFinite(same) ? same.toFixed(5) : "invalid answer"})`,
    `Same boxes as the Mac: ${gap.score < 0.2 && gap.place < 0.02 ? "yes" : "NO"} (${Number.isFinite(gap.score) && Number.isFinite(gap.place) ? `largest difference: sureness ${gap.score.toFixed(3)}, place ${gap.place.toFixed(4)}` : "invalid answer"})`,
    `Useless answers: ${m.brokenBoxes} box answers, ${m.brokenPrints} fingerprints. Broken box answers count against the share below`,
    `Pictures with at least one box: ${Math.round(m.withBoxes * 100)}%. Most at once: ${m.mostBoxes}`,
    `Loading: ${client.sizeKnown ? `${client.megabytes.toFixed(1)} MB reported by this browser,` : "size not told by this browser,"} in ${client.seconds.toFixed(1)} s`,
    `Page ended by the browser before this: ${ended ?? "no"}`,
    `Runtime: ${client.runtime}. Half precision: ${client.halfPrecision ? "yes" : "no"}. Camera: ${m.camera}`,
    `Device: ${device}`,
  ].join("\n");
}
