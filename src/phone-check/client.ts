import { startEngine, type Engine, type Found, type Sample } from "./engine";
import { downloads, totalMegabytes, type Download } from "./numbers";
import type { Answer, Started } from "./worker";

type Models = {
  halfPrecision: boolean;
  sample: Sample;
  boxes(frame: ImageBitmap): Promise<Found>;
  tap(frame: ImageBitmap): Promise<number[]>;
};
export type Client = Models & { where: "worker" | "page"; megabytes: number; seconds: number };

/** `files` fills up with what the worker loaded, also when the worker fails. */
async function inWorker(onProgress: (megabytes: number) => void, files: Download[]): Promise<Models> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { done(result: unknown): void; fail(error: Error): void }>();
  let next = 0;
  let received = 0;
  worker.onerror = (event) => {
    // It stopped without a list of files, so count what it had reported.
    files.push({ url: "worker", size: received * 1e6, sent: received * 1e6 });
    for (const { fail } of waiting.values()) fail(new Error(event.message || "the worker stopped"));
    waiting.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if ("progress" in data) return onProgress((received = data.progress));
    const ask = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) {
      files.push(...data.downloads);
      ask?.fail(new Error(data.error));
    } else {
      ask?.done(data.result);
    }
  };
  const ask = <T>(job: "start" | "boxes" | "tap", frame?: ImageBitmap) =>
    new Promise<T>((done, fail) => {
      const id = next++;
      waiting.set(id, { done: done as (result: unknown) => void, fail });
      worker.postMessage({ id, job, frame }, frame ? [frame] : []);
    });
  try {
    const started = await ask<Started>("start");
    files.push(...started.downloads);
    return { halfPrecision: started.halfPrecision, sample: started.sample, boxes: (frame) => ask("boxes", frame), tap: (frame) => ask("tap", frame) };
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

function onPage(engine: Engine): Models {
  const closing = async <T>(frame: ImageBitmap, work: Promise<T>) => work.finally(() => frame.close());
  return {
    halfPrecision: engine.halfPrecision,
    sample: engine.sample,
    boxes: (frame) => closing(frame, engine.findBoxes(frame)),
    tap: (frame) => closing(frame, engine.tap(frame)),
  };
}

/**
 * Tries a background worker first, so the page stays smooth, and the page itself if that fails.
 * Time and downloads are counted here, from the first moment, so a failed try counts as well.
 */
export async function startClient(onProgress: (megabytes: number) => void): Promise<{ client: Client; workerError?: string }> {
  const began = performance.now();
  const files: Download[] = [];
  const ready = (models: Models, where: Client["where"]): Client => ({
    ...models,
    where,
    megabytes: totalMegabytes([...files, ...downloads(performance)]),
    seconds: (performance.now() - began) / 1000,
  });
  try {
    return { client: ready(await inWorker(onProgress, files), "worker") };
  } catch (error) {
    const workerError = error instanceof Error ? error.message : String(error);
    return { client: ready(onPage(await startEngine(onProgress)), "page"), workerError };
  }
}
