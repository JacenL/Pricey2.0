import { startEngine, type Engine, type Found, type OnProgress, type Sample, type Speed } from "./engine";
import models from "./models.json";
import { downloads, sizesKnown, totalMegabytes, type Download } from "./numbers";
import type { Answer, Started } from "./worker";

type Models = {
  halfPrecision: boolean;
  runtime: string;
  sample: Sample;
  speeds(): Promise<Speed[]>;
  boxes(frame: ImageBitmap): Promise<Found>;
  tap(frame: ImageBitmap): Promise<number[]>;
};
export type Client = Models & { where: "worker" | "page"; megabytes: number; sizeKnown: boolean; seconds: number };

const PATIENCE = 20_000;
const BIG_FILES = [models.boxes.file, models.fingerprint.file, ".wasm"];

/** Loading may take long on slow Wi-Fi, but one picture may not. */
function withinTime<T>(work: () => Promise<T>, onTimeout: () => void = () => {}): Promise<T> {
  let late: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, fail) => {
    late = setTimeout(() => {
      onTimeout();
      fail(new Error("the models stopped answering"));
    }, PATIENCE);
  });
  return Promise.race([Promise.resolve().then(work), timeout]).finally(() => clearTimeout(late));
}

/** `files` fills up with what the worker loaded, also when the worker fails. */
async function inWorker(onProgress: OnProgress, files: Download[]): Promise<Models> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { done(result: unknown): void; fail(error: Error): void }>();
  let next = 0;
  const received = new Map<string, number>();
  let stopped: Error | undefined;
  const stop = (reason: string) => {
    stopped = new Error(reason);
    for (const { fail } of waiting.values()) fail(stopped);
    waiting.clear();
    worker.terminate();
  };
  worker.onerror = (event) => {
    // It stopped without a list of files, so count the pieces it had reported.
    for (const [url, bytes] of received) files.push({ url: new URL(url, location.href).href, size: bytes, sent: bytes });
    stop(event.message || "the worker stopped");
  };
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if ("progress" in data) {
      const { url, bytes } = data.progress;
      received.set(url, (received.get(url) ?? 0) + bytes);
      return onProgress(url, bytes);
    }
    const ask = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) {
      files.push(...data.downloads);
      ask?.fail(new Error(data.error));
    } else {
      ask?.done(data.result);
    }
  };
  const ask = <T>(job: "start" | "speeds" | "boxes" | "tap", frame?: ImageBitmap) =>
    new Promise<T>((done, fail) => {
      if (stopped) {
        frame?.close();
        return fail(stopped);
      }
      const id = next++;
      waiting.set(id, {
        done: (result) => done(result as T),
        fail,
      });
      try {
        worker.postMessage(frame ? { id, job, frame } : { id, job }, frame ? [frame] : []);
      } catch (error) {
        waiting.delete(id);
        frame?.close();
        fail(error);
      }
    });
  try {
    const started = await ask<Started>("start");
    files.push(...started.downloads);
    const picture = <T>(job: "speeds" | "boxes" | "tap", frame?: ImageBitmap) =>
      withinTime(() => ask<T>(job, frame), () => stop("the models stopped answering"));
    return { halfPrecision: started.halfPrecision, runtime: started.runtime, sample: started.sample, speeds: () => picture("speeds"), boxes: (frame) => picture("boxes", frame), tap: (frame) => picture("tap", frame) };
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

function onPage(engine: Engine): Models {
  const closing = <T>(frame: ImageBitmap, work: () => Promise<T>) => withinTime(work).finally(() => frame.close());
  return {
    halfPrecision: engine.halfPrecision,
    runtime: engine.runtime,
    sample: engine.sample,
    speeds: () => withinTime(engine.speeds),
    boxes: (frame) => closing(frame, () => engine.findBoxes(frame)),
    tap: (frame) => closing(frame, () => engine.tap(frame)),
  };
}

/**
 * Tries a background worker first, so the page stays smooth, and the page itself if that fails.
 * Time and downloads are counted here, from the first moment, so a failed try counts as well.
 */
export async function startClient(onMegabytes: (total: number) => void): Promise<{ client: Client; workerError?: string }> {
  const began = performance.now();
  const files: Download[] = [];
  // Each try shows its own progress.
  const counter = (): OnProgress => {
    let total = 0;
    return (_, bytes) => onMegabytes((total += bytes) / 1e6);
  };
  const ready = (ways: Models, where: Client["where"]): Client => {
    const all = [...files, ...downloads(performance)];
    return { ...ways, where, megabytes: totalMegabytes(all), sizeKnown: sizesKnown(all, BIG_FILES), seconds: (performance.now() - began) / 1000 };
  };
  try {
    return { client: ready(await inWorker(counter(), files), "worker") };
  } catch (error) {
    const workerError = error instanceof Error ? error.message : String(error);
    return { client: ready(onPage(await startEngine(counter())), "page"), workerError };
  }
}
