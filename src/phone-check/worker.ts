import { startEngine, type Engine, type Found, type Sample } from "./engine";
import { downloads, type Download } from "./numbers";

export type Ask = { id: number; job: "start" } | { id: number; job: "boxes" | "tap"; frame: ImageBitmap };
export type Started = { halfPrecision: boolean; runtime: string; sample: Sample; downloads: Download[] };
/** `progress` is the number of new bytes. */
export type Answer = { progress: number } | { id: number; error: string } | { id: number; result: Started | Found | number[] };

let engine: Engine | undefined;
const say = (answer: Answer) => self.postMessage(answer);

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if (data.job === "start") {
      engine = await startEngine((progress) => say({ progress }));
      say({ id: data.id, result: { halfPrecision: engine.halfPrecision, runtime: engine.runtime, sample: engine.sample, downloads: downloads(performance) } });
      return;
    }
    if (!engine) throw new Error("not started");
    say({ id: data.id, result: data.job === "boxes" ? await engine.findBoxes(data.frame) : await engine.tap(data.frame) });
  } catch (error) {
    say({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    if (data.job !== "start") data.frame.close();
  }
};
