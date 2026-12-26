import type { Answer, Job, Started } from "./worker";

const PICTURE_LIMIT = 20_000;
/** Loading may take long on slow Wi-Fi, so only a full minute without anything new counts as stuck. */
const QUIET_LIMIT = 60_000;

/** Loads the models in a background worker, so the page stays smooth. `onBytes` gets the size of each new piece. */
export async function startLink(onBytes: (bytes: number) => void) {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { done(result: unknown): void; fail(error: unknown): void }>();
  let next = 0;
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
      return onBytes(data.progress);
    }
    const ask = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) ask?.fail(new Error(data.error));
    else ask?.done(data.result);
  };
  const ask = <T>(job: Job | { job: "start" }, frame?: ImageBitmap) =>
    new Promise<T>((done, fail) => {
      if (stopped) {
        frame?.close();
        return fail(stopped);
      }
      const id = next++;
      waiting.set(id, { done: (result) => done(result as T), fail });
      worker.postMessage(frame ? { id, ...job, frame } : { id, ...job }, frame ? [frame] : []);
    });

  stillLoading();
  try {
    const started = await ask<Started>({ job: "start" });
    loading = false;
    clearTimeout(quiet);
    return {
      started,
      /** Why it stopped, if it did. */
      stopped: () => stopped,
      /** Hands the picture over: it cannot be used here afterwards. */
      send<T>(job: Job, frame: ImageBitmap) {
        const late = setTimeout(() => stop("the models stopped answering"), PICTURE_LIMIT);
        return ask<T>(job, frame).finally(() => clearTimeout(late));
      },
      stop,
    };
  } catch (error) {
    stop("loading failed");
    throw error;
  }
}
