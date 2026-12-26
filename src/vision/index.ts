import { compareWithMac } from "./check";
import type { Tap } from "./eyes";
import { startLink } from "./link";
import type { Point, Thing } from "./things";

export type { Tap } from "./eyes";
export type { Box, Point, Thing } from "./things";

/** Larger photos are made smaller first: the models see at most 448 pixels, and Safari ends pages that use too much memory. */
const LONGEST = 2000;

/** The picture stays the caller's: the worker gets a copy. */
function copyOf(picture: ImageBitmap): Promise<ImageBitmap> {
  const by = LONGEST / Math.max(picture.width, picture.height);
  if (by >= 1) return createImageBitmap(picture);
  return createImageBitmap(picture, { resizeWidth: Math.round(picture.width * by), resizeHeight: Math.round(picture.height * by), resizeQuality: "high" });
}

/**
 * Finds things in pictures, on the phone. `onProgress` gets the size of each new piece that arrives while loading.
 * It rejects when the models cannot run here or give other answers than they should.
 *
 * Wait for each `look` before the next one, so that a tap is next in line. Pictures are not closed here: close
 * each camera picture after its answer. For a chosen photo, call `choose` once, then `tap`.
 * An answer that never comes, or a crash, rejects, and everything after it too. Then start again.
 */
export async function startVision(onProgress: (bytes: number) => void) {
  const link = await startLink(onProgress);
  const { samePrint, sameBoxes } = compareWithMac(link.started.sample);
  if (!samePrint || !sameBoxes) {
    link.stop("the models give wrong answers on this device");
    throw new Error("the models give wrong answers on this device");
  }
  // The models take one job at a time. Nothing is copied for a job that can no longer run.
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const mine = last.then(() => {
      const stopped = link.stopped();
      if (stopped) throw stopped;
      return job();
    });
    last = mine.catch(() => {});
    return mine;
  }
  return {
    /** The few things that get an outline. The same thing keeps its number while it stays in view. A tap finds the others too. */
    look: (picture: ImageBitmap): Promise<Thing[]> => inTurn(async () => link.send({ job: "look" }, await copyOf(picture))),
    /** The boxes of a chosen photo. It forgets the camera's things, and the first `look` afterwards starts fresh too. */
    choose: (picture: ImageBitmap): Promise<Thing[]> => inTurn(async () => link.send({ job: "choose" }, await copyOf(picture))),
    /** `at` is the place as shares of the picture, like a box. */
    tap: (picture: ImageBitmap, at: Point): Promise<Tap> => inTurn(async () => link.send({ job: "pick", at: { x: at.x, y: at.y } }, await copyOf(picture))),
    stop: () => link.stop("stopped"),
  };
}
