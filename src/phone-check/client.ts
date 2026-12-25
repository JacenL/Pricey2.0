import { startEngine, type Engine, type Found, type Loaded, type Sample } from "./engine";
import { megabytesDownloaded } from "./numbers";
import type { Answer } from "./worker";

export type Client = {
  where: "worker" | "page";
  loaded: Loaded;
  sample: Sample;
  boxes(frame: ImageBitmap): Promise<Found>;
  tap(frame: ImageBitmap): Promise<number[]>;
};

async function inWorker(onProgress: (megabytes: number) => void, onFailed: (megabytes: number) => void): Promise<Client> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { done(result: unknown): void; fail(error: Error): void }>();
  let next = 0;
  const failAll = (message: string) => {
    for (const { fail } of waiting.values()) fail(new Error(message));
    waiting.clear();
  };
  let received = 0;
  worker.onerror = (event) => failAll(event.message || "the worker stopped");
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if ("progress" in data) return onProgress((received = data.progress));
    const ask = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) {
      received = Math.max(received, data.megabytes);
      ask?.fail(new Error(data.error));
    }
    else ask?.done(data.result);
  };
  const ask = <T>(job: "start" | "boxes" | "tap", frame?: ImageBitmap) =>
    new Promise<T>((done, fail) => {
      const id = next++;
      waiting.set(id, { done: done as (result: unknown) => void, fail });
      worker.postMessage({ id, job, frame }, frame ? [frame] : []);
    });
  try {
    const { loaded, sample } = await ask<{ loaded: Loaded; sample: Sample }>("start");
    // A worker only sees its own downloads, so add the page's.
    loaded.megabytes += megabytesDownloaded(performance);
    return { where: "worker", loaded, sample, boxes: (frame) => ask("boxes", frame), tap: (frame) => ask("tap", frame) };
  } catch (error) {
    onFailed(received);
    worker.terminate();
    throw error;
  }
}

function onPage(engine: Engine): Client {
  const closing = async <T>(frame: ImageBitmap, work: Promise<T>) => work.finally(() => frame.close());
  return {
    where: "page",
    loaded: engine.loaded,
    sample: engine.sample,
    boxes: (frame) => closing(frame, engine.findBoxes(frame)),
    tap: (frame) => closing(frame, engine.tap(frame)),
  };
}

/** Tries a background worker first, so the page stays smooth, and the page itself if that fails. */
export async function startClient(onProgress: (megabytes: number) => void): Promise<{ client: Client; workerError?: string }> {
  const began = performance.now();
  let wasted = 0;
  try {
    return { client: await inWorker(onProgress, (megabytes) => (wasted = megabytes)) };
  } catch (error) {
    const workerError = error instanceof Error ? error.message : String(error);
    const client = onPage(await startEngine(onProgress));
    // Count the failed try as well. If the browser had kept those files this counts them twice, which is the safe side.
    client.loaded.megabytes += wasted;
    client.loaded.seconds = (performance.now() - began) / 1000;
    return { client, workerError };
  }
}
