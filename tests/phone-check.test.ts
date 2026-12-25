import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { followCamera, type Camera } from "../src/phone-check/camera";
import { startClient, type Client } from "../src/phone-check/client";
import * as engine from "../src/phone-check/engine";
import { agreement, boxesWork, boxGap, downloads, fingerprintWorks, percentile, sizesKnown, totalMegabytes, updatesPerSecond, type Box } from "../src/phone-check/numbers";
import stored from "../src/phone-check/reference.json";
import { measure, report } from "../src/phone-check/run";
import { startClue } from "../src/phone-check/clue";
import type { Answer } from "../src/phone-check/worker";

// The model returns 300 rows; the Mac reference keeps only the surest ones.
const reference = { fingerprint: stored.fingerprint, boxes: [...stored.boxes as Box[], ...Array.from({ length: 300 - stored.boxes.length }, (): Box => [-100, 0.5, 0.5, 0, 0])] };

describe("numbers", () => {
  it("finds the middle and the 95% value without changing the list", () => {
    const values = [5, 1, 4, 2, 3];
    expect(percentile(values, 0.5)).toBe(3);
    expect(percentile(values, 0.95)).toBe(5);
    expect(values).toEqual([5, 1, 4, 2, 3]);
    expect(percentile([], 0.5)).toBeNaN();
  });

  it("counts updates in each second, and shows a second with none", () => {
    expect(updatesPerSecond([1000, 1500, 1999, 3000, 9000, 500], 1000, 3)).toEqual([3, 0, 1]);
  });

  it("compares fingerprints, and never calls a broken one the same", () => {
    expect(agreement([1, 2], [2, 4])).toBeCloseTo(1);
    expect(agreement([1, 0], [0, 1])).toBe(0);
    expect(agreement([NaN, 1], [1, 1])).toBeNaN();
    expect(agreement([1], [1, 2])).toBeNaN();
  });
});

describe("boxGap", () => {
  const boxes: Box[] = [[2, 0.5, 0.5, 0.2, 0.2], [1, 0.1, 0.1, 0.1, 0.1]];
  it("accepts equal boxes in another order", () => {
    expect(boxGap([boxes[1]!, boxes[0]!], boxes)).toEqual({ score: 0, place: 0 });
  });
  it("notices a box in the wrong place, even when the scores match", () => {
    expect(boxGap([[2, 0.9, 0.5, 0.2, 0.2], boxes[1]!], boxes).place).toBeCloseTo(0.4);
  });
  it("notices a confident box that should not be there", () => {
    expect(boxGap([[9, 0.1, 0.1, 0.2, 0.2], ...boxes], boxes).score).toBeGreaterThan(1);
    expect(boxGap([...boxes, [-3, 0.7, 0.7, 0.1, 0.1]], boxes)).toEqual({ score: 0, place: 0 });
  });
  it("never calls broken or missing boxes equal", () => {
    expect(boxGap(boxes.map(([score]) => [score, NaN, NaN, NaN, NaN]), boxes).place).toBeNaN();
    expect(boxGap([], boxes).score).toBeNaN();
  });
});

describe("useless answers", () => {
  it.each([
    [-0.1, 0.5, 0.1, 0.1], [1.1, 0.5, 0.1, 0.1],
    [0.5, -0.1, 0.1, 0.1], [0.5, 1.1, 0.1, 0.1],
    [-0.05, 0.5, 0.1, 0.1], [1.05, 0.5, 0.1, 0.1],
    [0.5, -0.05, 0.1, 0.1], [0.5, 1.05, 0.1, 0.1],
  ])("rejects a box with no visible area (%s, %s, %s, %s)", (x, y, w, h) => {
    expect(boxesWork([[2, x, y, w, h], [-4, 0.5, 0.5, 0, 0]], 2)).toBe(false);
  });

  it.each([
    [-0.04, 0.5, 0.1, 0.1], [1.04, 0.5, 0.1, 0.1], [0.5, -0.04, 0.1, 0.1], [0.5, 1.04, 0.1, 0.1],
    [-0.2, 0.5, 0.6, 0.1], [1.2, 0.5, 0.6, 0.1], [0.5, -0.2, 0.1, 0.6], [0.5, 1.2, 0.1, 0.6],
  ])("accepts a partly visible box (%s, %s, %s, %s)", (x, y, w, h) => {
    expect(boxesWork([[2, x, y, w, h], [-4, 0.5, 0.5, 0, 0]], 2)).toBe(true);
  });

  it("knows boxes that cannot be drawn", () => {
    const good: Box[] = [[2, 0.5, 0.5, 0.1, 0.1], [-4, 0.5, 0.5, 0, 0]];
    expect(boxesWork(good, 2)).toBe(true);
    expect(boxesWork(good, 3)).toBe(false);
    expect(boxesWork([[2, NaN, NaN, NaN, NaN], good[1]!], 2)).toBe(false);
    expect(boxesWork([[2, 0.5, 0.5, 0, 0.1], good[1]!], 2)).toBe(false);
    expect(boxesWork([[2, 40, 0.5, 0.1, 0.1], good[1]!], 2)).toBe(false);
    expect(boxesWork(new Array<Box>(300).fill([0, 0, 0, 0, 0]), 300)).toBe(false);
  });
  it("knows fingerprints that match nothing", () => {
    expect(fingerprintWorks([0, 0.2], 2)).toBe(true);
    expect(fingerprintWorks([0.2], 512)).toBe(false);
    expect(fingerprintWorks([0, 0], 2)).toBe(false);
    expect(fingerprintWorks([NaN, 0.2], 2)).toBe(false);
  });
});

describe("downloads", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the runtime that Safari can keep in memory when the browser has it", () => {
    vi.stubGlobal("WebAssembly", { Suspending: class {} });
    expect(engine.runtime().file).toContain("jspi");
    vi.stubGlobal("WebAssembly", {});
    expect(engine.runtime()).toEqual({ name: "asyncify", file: "/runtime/ort.webgpu.min.mjs" });
  });

  it("explains how to get a missing runtime", async () => {
    await expect(engine.loadRuntime("/runtime/not-there.mjs")).rejects.toThrow("run node scripts/get-models.mjs");
  });

  it("knows when the browser hid the size of even one big file", () => {
    const [model, wasm] = [{ url: "/models/a.onnx", size: 5, sent: 5 }, { url: "/runtime/x.wasm", size: 3, sent: 0 }];
    expect(sizesKnown([model, wasm], ["a.onnx", ".wasm"])).toBe(true);
    expect(sizesKnown([model, { ...wasm, size: 0 }], ["a.onnx", ".wasm"])).toBe(false);
    expect(sizesKnown([model], ["a.onnx", ".wasm"])).toBe(false);
  });

  it("explains how to get missing model files", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    await expect(engine.download("/models/missing.onnx", 1, "unused", () => {})).rejects.toThrow("node scripts/get-models.mjs");
    const decision = readFileSync(new URL("../docs/decisions/0002-recognition.md", import.meta.url), "utf8");
    expect(decision.split("## Where the model files live")[1]?.split("\n## ")[0]).toContain("node scripts/get-models.mjs");
  });

  it("counts the page, every file once, and only what was really sent again", () => {
    const entries: Record<string, object[]> = {
      navigation: [{ name: "/", encodedBodySize: 1e6, transferSize: 1e6 }],
      resource: [{ name: "/model", encodedBodySize: 2e6, transferSize: 0 }, {}],
    };
    const page = downloads({ getEntriesByType: (type) => entries[type] ?? [] });
    expect(totalMegabytes(page)).toBe(3);
    const worker = [{ url: "/model", size: 2e6, sent: 2e6 }];
    expect(totalMegabytes([...worker, ...page])).toBe(3);
    expect(totalMegabytes([...worker, ...page, { url: "/model", size: 2e6, sent: 2e6 }])).toBe(5);
  });
});

describe("startClient", () => {
  afterEach(() => void (vi.unstubAllGlobals(), vi.restoreAllMocks(), vi.useRealTimers()));
  const models = { halfPrecision: true, runtime: "JSPI", sample: reference, speeds: async () => [], findBoxes: async () => 0, tap: async () => [] };
  const file = { url: "/model", size: 16e6, sent: 16e6 };
  function workerThatSays(answer: (id: number) => Answer) {
    vi.stubGlobal("Worker", class {
      onmessage?: (event: { data: Answer }) => void;
      onerror?: (event: { message: string }) => void;
      constructor() {
        workers.push(this);
      }
      terminate() {}
      postMessage({ id, job }: { id: number; job: string }) {
        if (job === "start") setTimeout(() => this.onmessage?.({ data: answer(id) }), 30);
      }
    });
  }
  const workers: { onerror?: (event: { message: string }) => void }[] = [];
  const crash = (message: string) => workers.at(-1)!.onerror!({ message });
  const frame = () => ({ close: vi.fn() }) as unknown as ImageBitmap;

  it.each([
    ["boxes", "success"], ["boxes", "failure"], ["tap", "success"], ["tap", "failure"],
  ] as const)("times out page %s and closes its picture once, even after late %s", async (job, outcome) => {
    workerThatSays((id) => ({ id, error: "no worker", downloads: [] }));
    let finish!: () => void;
    const answer = new Promise<void>((resolve, reject) => { finish = () => outcome === "success" ? resolve() : reject(new Error("late failure")); });
    vi.spyOn(engine, "startEngine").mockResolvedValue({ ...models, findBoxes: () => answer.then(() => 1), tap: () => answer.then(() => stored.fingerprint) });
    const { client } = await startClient(() => {});
    vi.useFakeTimers();
    const picture = frame();
    let failure: unknown;
    const pending = client[job](picture).catch((error: unknown) => { failure = error; });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(failure).toBeUndefined();
    expect(picture.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("stopped answering");
    expect(picture.close).toHaveBeenCalledTimes(1);
    await pending;
    finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(picture.close).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["success", "rejection", "throw"])("closes page pictures once after %s", async (outcome) => {
    workerThatSays((id) => ({ id, error: "no worker", downloads: [] }));
    const findBoxes = () => {
      if (outcome === "throw") throw new Error("broken");
      return outcome === "rejection" ? Promise.reject(new Error("broken")) : Promise.resolve(1);
    };
    vi.spyOn(engine, "startEngine").mockResolvedValue({ ...models, findBoxes });
    const { client } = await startClient(() => {});
    const picture = frame();
    const result = Promise.resolve().then(() => client.boxes(picture));
    if (outcome === "success") await expect(result).resolves.toBe(1);
    else await expect(result).rejects.toThrow("broken");
    expect(picture.close).toHaveBeenCalledTimes(1);
  });

  it("counts a crashed worker's file once when the page reuses it", async () => {
    vi.stubGlobal("location", { href: "https://test.example/phone-check" });
    workerThatSays(() => ({ progress: { url: "/models/boxes", bytes: 16e6 } }));
    vi.spyOn(engine, "startEngine").mockResolvedValue(models);
    vi.spyOn(performance, "getEntriesByType").mockImplementation((type) =>
      type === "resource" ? ([{ name: "https://test.example/models/boxes", encodedBodySize: 16e6, transferSize: 0 }] as unknown as PerformanceEntryList) : [],
    );
    const starting = startClient(() => {});
    await new Promise((done) => setTimeout(done, 50));
    crash("out of memory");
    const { client, workerError } = await starting;
    expect(workerError).toBe("out of memory");
    expect(client.megabytes).toBe(16);
  });

  it("refuses work after the worker has stopped, and gives up on one that never answers", async () => {
    workerThatSays((id) => ({ id, result: { halfPrecision: true, runtime: "JSPI", sample: reference, downloads: [] } }));
    const stopped = (await startClient(() => {})).client;
    crash("crashed");
    const picture = frame();
    await expect(stopped.boxes(picture)).rejects.toThrow("crashed");
    expect(picture.close).toHaveBeenCalled();

    const silent = (await startClient(() => {})).client;
    vi.useFakeTimers();
    const waiting = expect(silent.tap(frame())).rejects.toThrow("stopped answering");
    await vi.advanceTimersByTimeAsync(20_000);
    await waiting;
    vi.useRealTimers();
  });

  it("counts the time and downloads of a failed worker too", async () => {
    workerThatSays((id) => ({ id, error: "no graphics chip", downloads: [file] }));
    vi.spyOn(engine, "startEngine").mockImplementation(async () => (await new Promise((done) => setTimeout(done, 30)), models));
    const { client, workerError } = await startClient(() => {});
    expect(workerError).toBe("no graphics chip");
    expect(client.where).toBe("page");
    expect(client.megabytes).toBeCloseTo(16);
    expect(client.seconds).toBeGreaterThan(0.055);
  });

  it("counts the whole start of a worker that works", async () => {
    workerThatSays((id) => ({ id, result: { halfPrecision: true, runtime: "JSPI", sample: reference, downloads: [file] } }));
    const { client, workerError } = await startClient(() => {});
    expect(workerError).toBeUndefined();
    expect(client.where).toBe("worker");
    expect(client.megabytes).toBeCloseTo(16);
    expect(client.seconds).toBeGreaterThan(0.025);
  });
});

describe("startClue", () => {
  afterEach(() => void vi.useRealTimers());
  function visit(saved: Map<string, string>) {
    let leave = () => {};
    const store = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value), removeItem: (key: string) => void saved.delete(key) };
    const clue = startClue(store, { addEventListener: (_: string, listener: unknown) => void (leave = listener as () => void) } as unknown as Window);
    return { clue, leave: () => leave() };
  }
  it("tells the next visit what the page was doing when the browser ended it", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
    const saved = new Map<string, string>();
    const first = visit(saved).clue;
    expect(first.ended).toBeUndefined();
    first.now("loading");
    first.now("testing");
    vi.advanceTimersByTime(12_000);
    expect(visit(saved).clue.ended).toBe("testing, 12 s in");
    expect(visit(saved).clue.ended).toBeUndefined();
  });
  it("says nothing after a normal reload", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
    const saved = new Map<string, string>();
    const { clue, leave } = visit(saved);
    clue.now("testing");
    leave();
    vi.advanceTimersByTime(5000);
    expect(visit(saved).clue.ended).toBeUndefined();
  });
});

describe("followCamera", () => {
  function fakeVideo() {
    let next: (() => void) | undefined;
    return {
      videoWidth: 1280,
      videoHeight: 720,
      requestVideoFrameCallback: (call: () => void) => ((next = call), 1),
      cancelVideoFrameCallback: vi.fn(),
      deliver: () => next?.(),
    };
  }
  beforeEach(() => void vi.stubGlobal("createImageBitmap", vi.fn(async () => ({}))));
  afterEach(() => void (vi.unstubAllGlobals(), vi.useRealTimers()));

  it("hands out each camera picture once, and waits for the next one", async () => {
    const video = fakeVideo();
    const camera = followCamera(video as unknown as HTMLVideoElement);
    video.deliver();
    await camera.nextPicture();
    let second = false;
    const waiting = camera.nextPicture().then(() => (second = true));
    await new Promise((done) => setTimeout(done, 20));
    expect(second).toBe(false);
    video.deliver();
    await waiting;
    expect(camera.delivered()).toBe(2);
  });

  it("gives up when the camera stops", async () => {
    vi.useFakeTimers();
    const camera = followCamera(fakeVideo() as unknown as HTMLVideoElement);
    const waiting = expect(camera.nextPicture()).rejects.toThrow("stopped sending");
    await vi.advanceTimersByTimeAsync(5000);
    await waiting;
  });
});

describe("measure", () => {
  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => void vi.useRealTimers());

  /** A camera with a fixed number of pictures a second, and models with fixed times. */
  async function run(perSecond: number, boxMs: number, tapMs: number, found: number | null | (number | null)[] = 1, print = stored.fingerprint, slowBoxAt = Infinity, speeds: Client["speeds"] = async () => []) {
    const gap = 1000 / perSecond;
    let used = -1;
    const picture = {} as ImageBitmap;
    const camera: Camera = {
      size: "test",
      delivered: () => Math.floor(performance.now() / gap),
      currentPicture: async () => picture,
      async nextPicture() {
        while (Math.floor(performance.now() / gap) === used) await wait(1);
        used = Math.floor(performance.now() / gap);
        return picture;
      },
      stop: () => {},
    };
    let calls = 0;
    const client = { boxes: () => wait(performance.now() >= slowBoxAt ? ((slowBoxAt = Infinity), 2150) : boxMs).then(() => Array.isArray(found) ? found[calls++ % found.length] : found), tap: () => wait(tapMs).then(() => print), speeds } as unknown as Client;
    const result = measure(client, camera, () => {});
    await vi.advanceTimersByTimeAsync(40_000);
    return result;
  }

  it("cannot report more updates than the camera delivers", async () => {
    const slow = await run(5, 50, 20);
    expect(percentile(slow.seconds, 0.5)).toBeLessThanOrEqual(5);
    expect(slow.camera).toContain("5 pictures a second");
    expect(percentile((await run(30, 50, 20)).seconds, 0.5)).toBeGreaterThanOrEqual(14);
  });

  it("does not count useless answers as results", async () => {
    const broken = await run(30, 50, 20, null, [0, 0]);
    expect(Math.max(...broken.seconds)).toBe(0);
    expect(broken.tapTimes).toEqual([]);
    expect(broken.brokenBoxes).toBeGreaterThan(100);
    expect(broken.brokenPrints).toBeGreaterThanOrEqual(13);
  });

  it("knows how many pictures had a box", async () => {
    expect((await run(30, 50, 20, 0)).withBoxes).toBe(0);
    expect((await run(30, 50, 20, 2)).withBoxes).toBe(1);
  });

  it("counts only pictures with boxes toward the speed goal, and all model runs separately", async () => {
    const mixed = await run(30, 90, 20, [1, 1, 1, 1, 0]);
    expect(mixed.withBoxes).toBeCloseTo(0.8, 2);
    expect(percentile(mixed.seconds, 0.5)).toBeLessThan(10);
    expect(percentile(mixed.modelSeconds, 0.5)).toBeGreaterThanOrEqual(10);
    const empty = await run(30, 50, 20, 0);
    expect(Math.max(...empty.seconds)).toBe(0);
    expect(percentile(empty.modelSeconds, 0.5)).toBeGreaterThan(10);
  });

  it("counts broken answers against the share of pictures with boxes and includes their run time", async () => {
    const mixed = await run(30, 50, 20, [1, null]);
    expect(mixed.withBoxes).toBeCloseTo(0.5, 2);
    expect(mixed.boxTimes.length).toBeGreaterThan(mixed.brokenBoxes);
    const counted = mixed.modelSeconds.reduce((sum, value) => sum + value, 0);
    expect(counted - mixed.brokenBoxes).toBeCloseTo(counted * mixed.withBoxes);
    expect(mixed.modelSeconds.reduce((sum, value) => sum + value, 0)).toBeGreaterThan(mixed.seconds.reduce((sum, value) => sum + value, 0));
  });

  it("keeps the test when the extra speed check fails", async () => {
    const kept = await run(30, 50, 20, 1, stored.fingerprint, Infinity, async () => Promise.reject(new Error("the models stopped answering")));
    expect(kept.speeds).toEqual([]);
    expect(kept.tapTimes).toHaveLength(14);
  });

  it("leaves a late answer out of the speed and the share of pictures with a box", async () => {
    const late = await run(30, 50, 20, 0, stored.fingerprint, 29_000);
    const answers = late.modelSeconds.reduce((sum, value) => sum + value, 0);
    expect(late.boxTimes).toHaveLength(answers + 1);
    expect(Math.max(...late.boxTimes)).toBeGreaterThan(2000);
    const boxedLate = await run(30, 50, 20, [...new Array<number>(answers).fill(0), 1], stored.fingerprint, 29_000);
    expect(boxedLate.withBoxes).toBe(0);
  });

  it("counts a tap that waited past the end", async () => {
    const { tapTimes } = await run(30, 50, 50, 1, stored.fingerprint, 27_900);
    expect(tapTimes).toHaveLength(14);
    expect(Math.max(...tapTimes)).toBeGreaterThan(2000);
  });

  it("counts the wait for the boxes as part of a tap", async () => {
    const { tapTimes } = await run(30, 90, 470);
    expect(tapTimes.length).toBeGreaterThanOrEqual(13);
    expect(Math.min(...tapTimes)).toBeGreaterThanOrEqual(470);
    expect(Math.max(...tapTimes)).toBeGreaterThan(500);
  });
});

describe("report", () => {
  const client = (sample: Client["sample"]): Client => ({
    where: "worker",
    megabytes: 54.96,
    sizeKnown: true,
    seconds: 8,
    halfPrecision: true,
    runtime: "JSPI",
    speeds: async () => [],
    sample,
    boxes: async () => 0,
    tap: async () => [],
  });
  const measured = { seconds: [12, 9, 11], modelSeconds: [15, 13, 14], boxTimes: [80, 90], tapTimes: [120], mostBoxes: 4, withBoxes: 1, brokenPrints: 0, brokenBoxes: 0, speeds: [{ size: 448, ms: 61.4 }, { size: 320, ms: 40 }], camera: "1280 x 720" };

  it("rejects invalid startup answers even when their comparison would pass", () => {
    const tiny = reference.fingerprint.map((value) => value * 1e-9);
    expect(fingerprintWorks(tiny, reference.fingerprint.length)).toBe(false);
    expect(agreement(tiny, reference.fingerprint)).toBeCloseTo(1);
    const extra: Box[] = [...reference.boxes, [-100, 0.5, 0.5, 0, 0]];
    expect(boxesWork(extra, reference.boxes.length)).toBe(false);
    expect(boxGap(extra, reference.boxes)).toEqual({ score: 0, place: 0 });
    const text = report(client({ fingerprint: tiny, boxes: extra }), undefined, measured, undefined, "test");
    expect(text).toContain("Same fingerprint as the Mac: NO");
    expect(text).toContain("Same boxes as the Mac: NO");
  });

  it("says yes only when the phone gives the Mac's answer", () => {
    const right = report(client(reference), undefined, measured, undefined, "test");
    expect(right).toContain("Same fingerprint as the Mac: yes");
    expect(right).toContain("Same boxes as the Mac: yes");
    const flipped = { fingerprint: reference.fingerprint.map((v, i) => (i % 2 ? v : -v)), boxes: reference.boxes.map(([score, x, ...rest]): Box => [score, x + 0.3, ...rest]) };
    const broken = { fingerprint: reference.fingerprint.map(() => NaN), boxes: reference.boxes.map((): Box => [NaN, NaN, NaN, NaN, NaN]) };
    for (const sample of [flipped, broken]) {
      const wrong = report(client(sample), undefined, measured, undefined, "test");
      expect(wrong).toContain("Same fingerprint as the Mac: NO");
      expect(wrong).toContain("Same boxes as the Mac: NO");
    }
  });

  it("does not call the speed proven when nothing was boxed, or nothing was measured", () => {
    const empty = report(client(reference), undefined, { ...measured, mostBoxes: 0, withBoxes: 0, tapTimes: [] }, undefined, "test");
    expect(empty).toContain("NOT PROVEN");
    expect(empty).not.toContain("Goal: 10");
    expect(empty).toContain("From tap to fingerprint, waiting included: not measured");
    expect(empty).not.toContain("NaN");
    const missing = report(client(reference), undefined, { ...measured, seconds: [], modelSeconds: [], boxTimes: [], tapTimes: [], mostBoxes: 0, withBoxes: 0 }, undefined, "test");
    expect(missing).toContain("Box updates per second: not measured. NOT PROVEN");
    expect(missing).toContain("Box model runs per second: not measured");
    expect(missing).not.toMatch(/NaN|Infinity|Goal: 10/);
  });

  it("says when the browser hid the download size, and when it ended the page earlier", () => {
    const kept = report({ ...client(reference), sizeKnown: false }, undefined, measured, "testing, 12 s in", "test");
    expect(kept).toContain("Loading: size not told by this browser, in 8.0 s");
    expect(kept).toContain("Page ended by the browser before this: testing, 12 s in");
    const fresh = report(client(reference), undefined, measured, undefined, "test");
    expect(fresh).toContain("Loading: 55.0 MB in all");
    expect(fresh).toContain("Page ended by the browser before this: no");
    expect(fresh).toContain("448: 61 ms, 320: 40 ms");
  });

  it("shows the middle and the worst second, and why the worker failed", () => {
    const text = report(client(reference), "no graphics chip", measured, undefined, "test");
    expect(text).toContain("Box updates per second: 11 (middle), 9 (worst)");
    expect(text).toContain("Box model runs per second: 14 (middle), 13 (worst)");
    expect(text).toContain("worker failed: no graphics chip");
  });
});
