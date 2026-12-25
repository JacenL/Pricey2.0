import { startEngine, type Engine, type Found, type Sample, type Speed } from "./engine";
import { downloads, type Download } from "./numbers";

export type Ask = { id: number; job: "start" } | { id: number; job: "speeds" } | { id: number; job: "boxes" | "tap"; frame: ImageBitmap };
export type Started = { halfPrecision: boolean; runtime: string; sample: Sample; downloads: Download[] };
export type Answer =
  | { progress: { url: string; bytes: number } }
  | { id: number; error: string; downloads: Download[] }
  | { id: number; result: Started | Found | number[] | Speed[] };

let engine: Engine | undefined;
const say = (answer: Answer) => self.postMessage(answer);

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if (data.job === "start") {
      engine = await startEngine((url, bytes) => say({ progress: { url, bytes } }));
      say({ id: data.id, result: { halfPrecision: engine.halfPrecision, runtime: engine.runtime, sample: engine.sample, downloads: downloads(performance) } });
      return;
    }
    if (!engine) throw new Error("not started");
    if (data.job === "speeds") say({ id: data.id, result: await engine.speeds() });
    else say({ id: data.id, result: data.job === "boxes" ? await engine.findBoxes(data.frame) : await engine.tap(data.frame) });
  } catch (error) {
    say({ id: data.id, error: error instanceof Error ? error.message : String(error), downloads: downloads(performance) });
  } finally {
    if ("frame" in data) data.frame.close();
  }
};
