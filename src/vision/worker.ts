import { startEngine, type Engine, type Found, type Sample } from "./engine";
import { openEyes, type Tap } from "./eyes";
import { downloads, type Download } from "./numbers";
import type { Point, Thing } from "./things";

/** "boxes" and "tap" are the phone check's, "look", "choose" and "pick" the camera's. */
export type Job = { job: "boxes" | "tap" | "look" | "choose" } | { job: "pick"; at: Point };
export type Ask = { id: number; job: "start" } | ({ id: number; frame: ImageBitmap } & Job);
export type Started = { halfPrecision: boolean; runtime: string; sample: Sample; downloads: Download[] };
/** `progress` is the number of new bytes. */
export type Answer = { progress: number } | { id: number; error: string } | { id: number; result: Started | Found | number[] | Thing[] | Tap };

let engine: Engine | undefined;
let eyes: ReturnType<typeof openEyes<ImageBitmap>> | undefined;
const say = (answer: Answer, give: Transferable[] = []) => self.postMessage(answer, { transfer: give });

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if (data.job === "start") {
      engine = await startEngine((progress) => say({ progress }));
      eyes = openEyes(engine.models);
      say({ id: data.id, result: { halfPrecision: engine.halfPrecision, runtime: engine.runtime, sample: engine.sample, downloads: downloads(performance) } });
      return;
    }
    if (!engine || !eyes) throw new Error("not started");
    if (data.job === "pick") {
      const tap = await eyes.tap(data.frame, data.at);
      say({ id: data.id, result: tap }, "crop" in tap ? [tap.crop] : []);
    } else if (data.job === "look" || data.job === "choose") {
      say({ id: data.id, result: await eyes[data.job === "look" ? "watch" : "choose"](data.frame) });
    } else {
      say({ id: data.id, result: data.job === "boxes" ? await engine.findBoxes(data.frame) : await engine.tap(data.frame) });
    }
  } catch (error) {
    say({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    if (data.job !== "start") data.frame.close();
  }
};
