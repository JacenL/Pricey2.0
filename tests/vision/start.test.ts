import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startVision } from "@/vision";
import type { ModelBox } from "@/vision/numbers";
import reference from "@/vision/reference.json";
import type { Answer, Ask } from "@/vision/worker";

const sample = { fingerprint: reference.fingerprint, boxes: [...reference.boxes as ModelBox[], ...Array.from({ length: 300 - reference.boxes.length }, (): ModelBox => [-100, 0.5, 0.5, 0, 0])] };
type Copy = { width: number; height: number; options?: ImageBitmapOptions; close: () => void };

describe("startVision", () => {
  const worker = {
    onmessage: undefined as ((event: { data: Answer }) => void) | undefined,
    onerror: undefined as ((event: { message: string }) => void) | undefined,
    terminate: vi.fn(),
    postMessage: vi.fn<(ask: Ask, give: unknown[]) => void>(),
  };
  const say = (data: Answer) => worker.onmessage!({ data });
  const sent = () => worker.postMessage.mock.calls.map(([ask]) => ask).slice(1);
  const settled = () => new Promise((done) => setTimeout(done, 0));
  const picture = (width = 1280, height = 720) => ({ width, height, close: vi.fn() }) as unknown as ImageBitmap;

  beforeEach(() => {
    vi.stubGlobal("Worker", function () { return worker; });
    vi.stubGlobal("createImageBitmap", vi.fn(async (from: ImageBitmap, options?: ImageBitmapOptions): Promise<Copy> => ({ width: options?.resizeWidth ?? from.width, height: options?.resizeHeight ?? from.height, options, close: vi.fn() })));
  });
  afterEach(() => void (vi.unstubAllGlobals(), vi.clearAllMocks()));

  async function start(answers = sample) {
    const starting = startVision(() => {});
    say({ id: 0, result: { halfPrecision: true, runtime: "JSPI", sample: answers, downloads: [] } });
    return starting;
  }

  it("tells the size of each new piece while loading", async () => {
    const pieces: number[] = [];
    const starting = startVision((bytes) => pieces.push(bytes));
    say({ progress: 5 });
    say({ progress: 7 });
    say({ id: 0, result: { halfPrecision: true, runtime: "JSPI", sample, downloads: [] } });
    await starting;
    expect(pieces).toEqual([5, 7]);
  });

  it("does not start on a device whose answers are wrong", async () => {
    await expect(start({ ...sample, fingerprint: sample.fingerprint.map((value, i) => (i % 2 ? value : -value)) })).rejects.toThrow("wrong answers");
    expect(worker.terminate).toHaveBeenCalled();
  });

  it("gives the models one job at a time, in order, and leaves the caller's picture alone", async () => {
    const vision = await start();
    const mine = picture();
    const [looking, tapping] = [vision.look(mine), vision.tap(mine, { x: 0.1, y: 0.2 })];
    await settled();
    expect(sent()).toMatchObject([{ job: "look" }]);
    say({ id: 1, result: [] });
    expect(await looking).toEqual([]);
    await settled();
    expect(sent()[1]).toMatchObject({ job: "pick", at: { x: 0.1, y: 0.2 } });
    say({ id: 2, result: { result: "nothing" } });
    expect(await tapping).toEqual({ result: "nothing" });
    expect(mine.close).not.toHaveBeenCalled();
    expect(worker.postMessage.mock.calls.slice(1).some(([, give]) => give.includes(mine))).toBe(false);
  });

  it("sends a chosen photo as a job of its own", async () => {
    const vision = await start();
    const [mine, box] = [picture(5712, 4284), { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }];
    const choosing = vision.choose(mine);
    await settled();
    expect(sent()).toMatchObject([{ job: "choose", frame: { width: 2000, height: 1500 } }]);
    say({ id: 1, result: [{ id: 4, category: "watch", box }] });
    expect(await choosing).toEqual([{ id: 4, category: "watch", box }]);
    expect(mine.close).not.toHaveBeenCalled();
  });

  it("goes on after one job failed", async () => {
    const vision = await start();
    const [bad, good] = [expect(vision.look(picture())).rejects.toThrow("useless"), vision.look(picture())];
    await settled();
    say({ id: 1, error: "the box model gave a useless answer" });
    await bad;
    await settled();
    say({ id: 2, result: [] });
    expect(await good).toEqual([]);
  });

  it("makes a large photo smaller without changing its shape", async () => {
    const vision = await start();
    void vision.look(picture(5712, 4284));
    await settled();
    expect(sent()[0]).toMatchObject({ frame: { width: 2000, height: 1500 } });
  });

  it.each(["stopped", "crashed"])("copies no more pictures once it has %s", async (how) => {
    const vision = await start();
    const mine = picture();
    const waiting = [vision.look(mine), vision.look(mine), vision.tap(mine, { x: 0.5, y: 0.5 })].map((job) => expect(job).rejects.toThrow(how));
    await settled();
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    if (how === "stopped") vision.stop();
    else worker.onerror!({ message: "crashed" });
    await Promise.all(waiting);
    await expect(vision.look(mine)).rejects.toThrow(how);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
  });

  it("ends everything that waits when it is stopped", async () => {
    const vision = await start();
    const waiting = [vision.look(picture()), vision.tap(picture(), { x: 0.5, y: 0.5 })].map((job) => expect(job).rejects.toThrow("stopped"));
    await settled();
    vision.stop();
    await Promise.all(waiting);
    expect(worker.terminate).toHaveBeenCalled();
  });
});
