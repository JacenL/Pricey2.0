import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as engine from "@/vision/engine";
import type { Ask } from "@/vision/worker";
import { boxAt, row } from "./helpers";

const crop = { name: "crop" };
const post = vi.fn();
const self = { postMessage: post } as { postMessage: typeof post; onmessage?: (event: { data: Ask }) => Promise<void> };
const frame = () => ({ width: 1280, height: 720, close: vi.fn() }) as unknown as ImageBitmap;
const ask = (data: Ask) => self.onmessage!({ data });

beforeAll(async () => {
  vi.stubGlobal("self", self);
  vi.spyOn(engine, "startEngine").mockResolvedValue({
    halfPrecision: true, runtime: "JSPI", sample: { fingerprint: [], boxes: [] }, findBoxes: async () => 3, tap: async () => [9],
    models: { find: async () => [row("Watch", boxAt(0.5, 0.5))], print: async () => [1, 2], cut: async () => crop as unknown as ImageBitmap },
  });
  await import("@/vision/worker");
});
afterAll(() => void (vi.unstubAllGlobals(), vi.restoreAllMocks()));
beforeEach(() => void post.mockClear());

it("refuses work before it has started, and still lets go of the picture", async () => {
  const picture = frame();
  await ask({ id: 1, job: "look", frame: picture });
  expect(post).toHaveBeenCalledWith({ id: 1, error: "not started" }, { transfer: [] });
  expect(picture.close).toHaveBeenCalledTimes(1);
});

it("answers the phone check and the camera, and hands the crop over", async () => {
  await ask({ id: 0, job: "start" });
  expect(post.mock.lastCall![0]).toMatchObject({ id: 0, result: { runtime: "JSPI" } });
  for (const [job, result] of [["boxes", 3], ["tap", [9]]] as const) {
    await ask({ id: 2, job, frame: frame() });
    expect(post).toHaveBeenLastCalledWith({ id: 2, result }, { transfer: [] });
  }
  const pictures = [frame(), frame(), frame(), frame(), frame()] as const;
  // Something new gets its outline from the second look on, so what is there for a moment only gets none.
  await ask({ id: 3, job: "look", frame: pictures[4] });
  expect(post).toHaveBeenLastCalledWith({ id: 3, result: [] }, { transfer: [] });
  await ask({ id: 3, job: "look", frame: pictures[0] });
  expect(post.mock.lastCall![0]).toMatchObject({ id: 3, result: [{ id: 1, category: "watch" }] });
  await ask({ id: 4, job: "pick", at: { x: 0.5, y: 0.5 }, frame: pictures[1] });
  expect(post).toHaveBeenLastCalledWith({ id: 4, result: { result: "item", thing: { id: 1, category: "watch", box: expect.anything() }, crop, fingerprint: [1, 2] } }, { transfer: [crop] });
  await ask({ id: 5, job: "pick", at: { x: 2, y: 2 }, frame: pictures[2] });
  expect(post).toHaveBeenLastCalledWith({ id: 5, result: { result: "nothing" } }, { transfer: [] });
  // A chosen photo starts fresh: the watch gets a new number.
  await ask({ id: 6, job: "choose", frame: pictures[3] });
  expect(post.mock.lastCall![0]).toMatchObject({ id: 6, result: [{ id: 2, category: "watch" }] });
  for (const { close } of pictures) expect(close).toHaveBeenCalledTimes(1);
});
