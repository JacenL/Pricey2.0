import type { Reply, Result } from "./worker";

/** Call after the page is ready. Progress is the number of new bytes, as in phone-check.
 * A call to cover transfers ownership of the crop to the worker. */
export async function startCovering(onProgress: (bytes: number) => void) {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let stopped = false;
  let loading = true;
  let pending: { resolve(value: Result | undefined): void; reject(error: Error): void } | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let deadline = Infinity;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    worker.terminate();
    pending?.reject(new Error("Could not check the picture"));
    pending = undefined;
  }

  function watch(ms: number) {
    clearTimeout(timer);
    deadline = performance.now() + ms;
    timer = setTimeout(stop, ms);
  }

  worker.onerror = worker.onmessageerror = stop;
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (stopped) return;
    if (!pending || !data || performance.now() > deadline) return stop();
    if (loading && data.kind === "progress") {
      watch(60_000);
      try { onProgress(data.bytes); } catch { stop(); }
      return;
    }
    if (loading && data.kind === "testing") return watch(5_000);
    if (loading && data.kind === "ready") {
      loading = false;
      pending.resolve(undefined);
    } else if (!loading && data.kind === "covered" && data.result) {
      const { picture, faces, plates } = data.result;
      if (!(picture instanceof Blob) || !picture.size || picture.type !== "image/jpeg" ||
        ![faces, plates].every(n => Number.isSafeInteger(n) && n >= 0)) return stop();
      pending.resolve(data.result);
    } else return stop();
    clearTimeout(timer);
    pending = undefined;
  };

  function send(crop?: ImageBitmap) {
    return new Promise<Result | undefined>((resolve, reject) => {
      if (pending || stopped) {
        crop?.close();
        return reject(new Error("Covering is unavailable"));
      }
      pending = { resolve, reject };
      watch(loading ? 60_000 : 5_000);
      try {
        if (loading) worker.postMessage(null);
        else if (crop?.width && crop.height) worker.postMessage(crop, [crop]);
        else stop();
      } catch {
        stop();
      }
    });
  }

  await send();
  return {
    async cover(crop: ImageBitmap): Promise<Result> {
      const result = await send(crop);
      if (!result || stopped) throw new Error("No checked picture");
      return result;
    },
    stop,
  };
}
