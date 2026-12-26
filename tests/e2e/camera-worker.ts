import type { Page } from "@playwright/test";
import type { Thing } from "../../src/vision";
import reference from "../../src/vision/reference.json" with { type: "json" };

type Box = Thing["box"];
/** What the made-up models see. `there` is what a tap finds, the first that fits. */
export type Scene = {
  things: Thing[];
  there: ({ box: Box } & ({ result: "item" | "ask"; thing: Thing; fingerprint: number[] } | { result: "closer" | "nothing" }))[];
  /** Loading waits while this is true. */
  waits?: boolean;
  /** Loading fails with this. */
  broken?: string;
};
const BUS = "made-up-models";

const sample = {
  fingerprint: reference.fingerprint,
  boxes: [...reference.boxes, ...Array.from({ length: 300 - reference.boxes.length }, () => [-100, 0.5, 0.5, 0, 0])],
};

const script = (scene: Scene) => `
  let scene = ${JSON.stringify(scene)};
  let changed = () => {};
  const bus = new BroadcastChannel("${BUS}");
  bus.onmessage = ({ data }) => { scene = { ...scene, ...data }; changed(); bus.postMessage("heard"); };
  const holds = (box, at) => at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h;
  self.onmessage = async ({ data: { id, job, frame, at } }) => {
    const say = (result, give = []) => self.postMessage({ id, result }, give);
    if (job === "start") {
      self.postMessage({ progress: 30e6 });
      while (scene.waits) await new Promise((go) => { changed = go; });
      if (scene.broken) return self.postMessage({ id, error: scene.broken });
      return say({ halfPrecision: true, runtime: "JSPI", sample: ${JSON.stringify(sample)}, downloads: [] });
    }
    if (job === "look" || job === "choose") say(scene.things);
    else {
      const found = scene.there.find(({ box }) => holds(box, at)) ?? { result: "nothing" };
      if (!found.thing) say({ result: found.result });
      else {
        const crop = await createImageBitmap(frame);
        say({ result: found.result, thing: found.thing, fingerprint: found.fingerprint, crop }, [crop]);
      }
    }
    frame.close();
  };`;

/** Puts made-up models in the place of the worker's file. The page itself does not know. */
export async function replaceModels(page: Page, scene: Scene) {
  let used = 0;
  await page.route(/\/_next\/static\/.*worker[^/]*\.js/, (route) => {
    used += 1;
    return route.fulfill({ contentType: "text/javascript", body: script(scene) });
  });
  return {
    used: () => used,
    /** Waits until the worker has heard it, so that the next tap meets the new scene. */
    change: (next: Partial<Scene>) => page.evaluate(([name, data]) => new Promise<void>((heard) => {
      const bus = new BroadcastChannel(name as string);
      bus.onmessage = () => {
        bus.close();
        heard();
      };
      bus.postMessage(data);
    }), [BUS, next] as const),
  };
}
