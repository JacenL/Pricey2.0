import type { Found, Sample } from "../vision/engine";
import models from "../vision/models.json";
import { downloads } from "../vision/numbers";
import type { Answer, Started } from "../vision/worker";
import { sizesKnown, totalMegabytes } from "./numbers";

export type Client = {
  megabytes: number;
  sizeKnown: boolean;
  seconds: number;
  halfPrecision: boolean;
  runtime: string;
  sample: Sample;
  boxes(frame: ImageBitmap): Promise<Found>;
  tap(frame: ImageBitmap): Promise<number[]>;
};

const BIG_FILES = [models.boxes.file, models.fingerprint.file, ".wasm"];
const PICTURE_LIMIT = 20_000;
/** Loading may take long on slow Wi-Fi, so only a full minute without anything new counts as stuck. */
const QUIET_LIMIT = 60_000;

/** Loads the models in a background worker, so the page stays smooth. Time counts from the first moment. */
export async function startClient(onMegabytes: (total: number) => void): Promise<Client> {
  const began = performance.now();
  const worker = new Worker(new URL("../vision/worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { done(result: unknown): void; fail(error: unknown): void }>();
  let next = 0;
  let bytes = 0;
  let stopped: Error | undefined;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let loading = true;

  function stop(reason: string) {
    stopped ??= new Error(reason);
    clearTimeout(quiet);
    worker.terminate();
    for (const { fail } of waiting.values()) fail(stopped);
    waiting.clear();
  }
  function stillLoading() {
    clearTimeout(quiet);
    quiet = setTimeout(() => stop("loading got stuck"), QUIET_LIMIT);
  }
  worker.onerror = (event) => stop(event.message || "the worker stopped");
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if (stopped) return;
    if ("progress" in data) {
      if (!loading || data.progress <= 0) return;
      stillLoading();
      return onMegabytes((bytes += data.progress) / 1e6);
    }
    const ask = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) ask?.fail(new Error(data.error));
    else ask?.done(data.result);
  };
  const ask = <T>(job: "start" | "boxes" | "tap", frame?: ImageBitmap) =>
    new Promise<T>((done, fail) => {
      if (stopped) {
        frame?.close();
        return fail(stopped);
      }
      const id = next++;
      waiting.set(id, { done: (result) => done(result as T), fail });
      worker.postMessage(frame ? { id, job, frame } : { id, job }, frame ? [frame] : []);
    });
  const picture = <T>(job: "boxes" | "tap", frame: ImageBitmap) => {
    const late = setTimeout(() => stop("the models stopped answering"), PICTURE_LIMIT);
    return ask<T>(job, frame).finally(() => clearTimeout(late));
  };

  stillLoading();
  try {
    const { downloads: loaded, ...started } = await ask<Started>("start");
    loading = false;
    clearTimeout(quiet);
    const files = [...loaded, ...downloads(performance)];
    return {
      ...started,
      megabytes: totalMegabytes(files),
      sizeKnown: sizesKnown(files, BIG_FILES),
      seconds: (performance.now() - began) / 1000,
      boxes: (frame) => picture("boxes", frame),
      tap: (frame) => picture("tap", frame),
    };
  } catch (error) {
    stop("loading failed");
    throw error;
  }
}
