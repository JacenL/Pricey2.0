import { startEngine, type Engine, type Found } from "./engine";
import { megabytesDownloaded } from "./numbers";

export type Ask = { id: number; job: "start" } | { id: number; job: "boxes" | "tap"; frame: ImageBitmap };
export type Answer =
  | { progress: number }
  | { id: number; error: string; megabytes: number }
  | { id: number; result: { loaded: Engine["loaded"]; sample: Engine["sample"] } | Found | number[] };

let engine: Engine | undefined;
const say = (answer: Answer) => self.postMessage(answer);

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if (data.job === "start") {
      engine = await startEngine((progress) => say({ progress }));
      say({ id: data.id, result: { loaded: engine.loaded, sample: engine.sample } });
      return;
    }
    if (!engine) throw new Error("not started");
    const result = data.job === "boxes" ? await engine.findBoxes(data.frame) : await engine.tap(data.frame);
    data.frame.close();
    say({ id: data.id, result });
  } catch (error) {
    say({ id: data.id, error: error instanceof Error ? error.message : String(error), megabytes: megabytesDownloaded(performance) });
  }
};
