import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as React from "react";
import PhoneCheck from "../src/app/phone-check/phone-check";
import * as clientModule from "../src/phone-check/client";
import * as cameraModule from "../src/vision/camera";
import * as runModule from "../src/phone-check/run";
import { followCamera, type Camera } from "../src/vision/camera";
import { startClient, type Client } from "../src/phone-check/client";
import * as engine from "../src/vision/engine";
import { fingerprintWorks, percentile, sizesKnown, totalMegabytes, updatesPerSecond } from "../src/phone-check/numbers";
import { agreement, boxesWork, boxGap, downloads, type ModelBox as Box } from "../src/vision/numbers";
import stored from "../src/vision/reference.json";
import { measure, report } from "../src/phone-check/run";
import { startClue } from "../src/phone-check/clue";
import type { Answer } from "../src/vision/worker";

vi.mock("react", async (original) => ({ ...await original<typeof React>(), useRef: vi.fn(), useState: vi.fn() }));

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
  it("keeps a valid match when a less sure extra box is closer", () => {
    const expected: Box[] = [[1, 0.5, 0.5, 0.2, 0.2], [0.85, 0.5, 0.5, 0.2, 0.2]];
    const found: Box[] = [[0.95, 0.5, 0.5, 0.2, 0.2], [1.1, 0.5, 0.5, 0.2, 0.2], [-5, 0.5, 0.5, 0.2, 0.2]];
    for (const want of [expected, [...expected].reverse()]) {
      for (const have of [found, [...found].reverse()]) {
        const gap = boxGap(have, want);
        expect(gap.score).toBeLessThan(0.2);
        expect(gap.place).toBeLessThan(0.02);
      }
    }
  });
  it("does not trade a failed place tolerance for a closer score", () => {
    const want: Box[] = [[1, 0.5, 0.5, 0.2, 0.2]];
    const gap = boxGap([[1, 0.521, 0.5, 0.2, 0.2], [0.81, 0.519, 0.5, 0.2, 0.2]], want);
    expect(gap.score).toBeLessThan(0.2);
    expect(gap.place).toBeLessThan(0.02);
  });
  it("agrees with trying every assignment of small ambiguous sets", () => {
    let seed = 17;
    const box = (): Box => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return [1 + (seed % 7) * 0.09, 0.5 + ((seed >>> 8) % 5) * 0.009, 0.5, 0.2, 0.2];
    };
    function possible(found: Box[], expected: Box[], floor: number): boolean {
      if (!expected.length) return found.every(([score]) => score - floor <= 0.2);
      const want = expected[0]!;
      return found.some((have, i) =>
        Math.abs(have[0] - want[0]) < 0.2 && Math.abs(have[1] - want[1]) < 0.02 &&
        possible(found.filter((_, j) => i !== j), expected.slice(1), floor));
    }
    for (let i = 0; i < 250; i++) {
      const found = Array.from({ length: 4 }, box);
      const expected = Array.from({ length: 3 }, box);
      const gap = boxGap(found, expected);
      expect(gap.score < 0.2 && gap.place < 0.02).toBe(possible(found, expected, Math.min(...expected.map(([score]) => score))));
    }
  });
  it("notices a box in the wrong place, even when the scores match", () => {
    expect(boxGap([[2, 0.9, 0.5, 0.2, 0.2], boxes[1]!], boxes).place).toBeCloseTo(0.4);
  });
  it("notices a confident box that should not be there", () => {
    expect(boxGap([[9, 0.1, 0.1, 0.2, 0.2], ...boxes], boxes).score).toBeGreaterThan(1);
    expect(boxGap([...boxes, [-3, 0.7, 0.7, 0.1, 0.1]], boxes)).toEqual({ score: 0, place: 0 });
  });
  it("notices copies of a right box", () => {
    expect(boxGap([...boxes, ...new Array<Box>(5).fill(boxes[0]!)], boxes).score).toBeCloseTo(1);
  });
  it("never calls broken or missing boxes equal", () => {
    expect(boxGap(boxes.map(([score]) => [score, NaN, NaN, NaN, NaN]), boxes).place).toBeNaN();
    expect(boxGap([], boxes).score).toBeNaN();
    expect(boxGap(boxes, [[NaN, 0.5, 0.5, 0.2, 0.2]]).score).toBeNaN();
    expect(boxGap([[2, 0.5] as unknown as Box, boxes[1]!], boxes).score).toBeNaN();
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
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => void (vi.unstubAllGlobals(), vi.useRealTimers()));
  const good: Answer = { id: 0, result: { halfPrecision: true, runtime: "JSPI", sample: reference, downloads: [{ url: "/model", size: 16e6, sent: 16e6 }] } };
  const frame = () => ({ close: vi.fn() }) as unknown as ImageBitmap;
  function fakeWorker() {
    const worker = {
      onmessage: undefined as ((event: { data: Answer }) => void) | undefined,
      onerror: undefined as ((event: { message: string }) => void) | undefined,
      terminate: vi.fn(),
      postMessage: vi.fn(),
      say: (data: Answer) => worker.onmessage!({ data }),
    };
    vi.stubGlobal("Worker", function () { return worker; });
    return worker;
  }
  async function ready() {
    const worker = fakeWorker();
    const starting = startClient(() => {});
    worker.say(good);
    return { worker, client: await starting };
  }

  it("counts the whole start and what the worker loaded", async () => {
    const worker = fakeWorker();
    const starting = startClient(() => {});
    await vi.advanceTimersByTimeAsync(3000);
    worker.say(good);
    const client = await starting;
    expect(client.megabytes).toBeCloseTo(16);
    expect(client.seconds).toBeCloseTo(3);
    expect(client.sizeKnown).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up when loading goes quiet, but not while pieces still arrive", async () => {
    const worker = fakeWorker();
    const totals: number[] = [];
    const failing = expect(startClient((total) => totals.push(total))).rejects.toThrow("loading got stuck");
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(50_000);
      worker.say({ progress: 1e6 });
    }
    expect(totals).toEqual([1, 2, 3, 4, 5]);
    expect(worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    await failing;
    expect(worker.terminate).toHaveBeenCalled();
  });

  it.each(["/runtime/slow.mjs", "/runtime/glue.mjs", "/runtime/code.wasm"])("keeps a slow runtime download alive on real byte progress: %s", async (file) => {
    const worker = fakeWorker();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start: (controller) => { body = controller; } }))));
    const totals: number[] = [];
    const starting = startClient((total) => totals.push(total));
    // Observe the rejection now so the old premature timeout is reported by assertions.
    const result = starting.catch((error: unknown) => error);
    const read = file.includes("slow") ? engine.loadRuntime : engine.downloadRuntime;
    const loading = read(file, (progress: number) => worker.say({ progress })).catch(() => {});
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(40_000);
      body?.enqueue(new TextEncoder().encode("// a piece of the runtime\n"));
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(totals).toHaveLength(3);
    body.close();
    await loading;
    worker.say(good);
    expect(await result).toHaveProperty("runtime", "JSPI");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends a runtime download that stops moving and ignores late progress", async () => {
    const worker = fakeWorker();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start: (controller) => { body = controller; } }))));
    const failing = expect(startClient(() => {})).rejects.toThrow("loading got stuck");
    const loading = engine.downloadRuntime("/runtime/hung.wasm", (progress) => worker.say({ progress }));
    await vi.advanceTimersByTimeAsync(40_000);
    body.enqueue(new Uint8Array([1]));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await failing;
    body.enqueue(new Uint8Array([2]));
    body.close();
    await loading;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not let empty progress keep loading alive or late progress start another timer", async () => {
    const worker = fakeWorker();
    const failing = expect(startClient(() => {})).rejects.toThrow("loading got stuck");
    await vi.advanceTimersByTimeAsync(59_999);
    worker.say({ progress: 0 });
    await vi.advanceTimersByTimeAsync(1);
    await failing;
    const { worker: loaded } = await ready();
    loaded.say({ progress: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("says why loading failed, and ends the worker", async () => {
    const worker = fakeWorker();
    const failing = expect(startClient(() => {})).rejects.toThrow("no graphics chip");
    worker.say({ id: 0, error: "no graphics chip" });
    await failing;
    expect(worker.terminate).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["boxes", "tap"] as const)("gives up on %s that never answer, also when the answer comes later", async (job) => {
    const { worker, client } = await ready();
    const pending = expect(client[job](frame())).rejects.toThrow("stopped answering");
    await vi.advanceTimersByTimeAsync(19_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(worker.terminate).toHaveBeenCalled();
    worker.say({ id: 1, result: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes on answers and errors, and keeps no timer", async () => {
    const { worker, client } = await ready();
    const [right, wrong] = [client.boxes(frame()), expect(client.tap(frame())).rejects.toThrow("broken")];
    worker.say({ id: 1, result: 4 });
    worker.say({ id: 2, error: "broken" });
    expect(await right).toBe(4);
    await wrong;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses work after the worker has crashed, and closes the picture", async () => {
    const { worker, client } = await ready();
    const pending = expect(client.boxes(frame())).rejects.toThrow("crashed");
    worker.onerror!({ message: "crashed" });
    await pending;
    const picture = frame();
    await expect(client.boxes(picture)).rejects.toThrow("crashed");
    expect(picture.close).toHaveBeenCalledTimes(1);
  });
});

describe("startClue", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] }));
  afterEach(() => void vi.useRealTimers());
  function visit(saved: Map<string, string>) {
    const page = new EventTarget();
    const fire = (type: string, persisted = false) => page.dispatchEvent(Object.assign(new Event(type), { persisted }));
    const store = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value), removeItem: (key: string) => void saved.delete(key) };
    const clue = startClue(store, page as unknown as Window);
    return { clue, fire, leave: (persisted = false) => fire("pagehide", persisted), back: () => fire("pageshow", true) };
  }
  it("tells the next visit what the page was doing when the browser ended it", () => {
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
    const saved = new Map<string, string>();
    const { clue, leave } = visit(saved);
    clue.now("testing");
    leave();
    vi.advanceTimersByTime(5000);
    expect(visit(saved).clue.ended).toBeUndefined();
  });

  it.each([false, true])("leaves no crash note or timer while the page stays away (cached: %s)", (persisted) => {
    const saved = new Map<string, string>();
    const { clue, leave } = visit(saved);
    clue.now("showing the results");
    vi.advanceTimersByTime(2000);
    leave(persisted);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(visit(saved).clue.ended).toBeUndefined();
  });

  it("restores the current step and its timer after Back, without resetting when the step began", () => {
    const saved = new Map<string, string>();
    const { clue, leave, back } = visit(saved);
    clue.now("loading");
    vi.advanceTimersByTime(1000);
    clue.now("showing an error");
    vi.advanceTimersByTime(2000);
    leave(true);
    vi.advanceTimersByTime(5000);
    back();
    expect(saved.get("phone-check")).toBe("showing an error, 7 s in");
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(3000);
    expect(visit(saved).clue.ended).toBe("showing an error, 10 s in");
  });

  it("keeps one timer through repeated cached returns and clears it when leaving again", () => {
    const saved = new Map<string, string>();
    const { clue, leave, back } = visit(saved);
    clue.now("testing");
    for (let i = 0; i < 2; i++) {
      leave(true);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(1000);
      back();
      back();
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(1000);
      expect(saved.get("phone-check")).toBe(`testing, ${(i + 1) * 2} s in`);
    }
    leave();
    vi.advanceTimersByTime(1000);
    expect(vi.getTimerCount()).toBe(0);
    expect(visit(saved).clue.ended).toBeUndefined();
  });

  it("does not invent a step on initial pageshow or Back before anything started", () => {
    const saved = new Map<string, string>();
    const { clue, leave, back, fire } = visit(saved);
    fire("pageshow");
    leave(true);
    back();
    back();
    expect(saved.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    clue.now("loading");
    expect(saved.get("phone-check")).toBe("loading, 0 s in");
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each(["switching tabs", "locking the phone"])("keeps the last note if the browser ends the page while hidden after %s", () => {
    const saved = new Map<string, string>();
    const { clue, fire } = visit(saved);
    clue.now("testing");
    vi.advanceTimersByTime(2000);
    fire("blur");
    fire("visibilitychange");
    // A suspended page may get no more timer ticks and no pagehide before being ended.
    expect(saved.get("phone-check")).toBe("testing, 2 s in");
    expect(visit(saved).clue.ended).toBe("testing, 2 s in");
  });

  it("keeps recording when a hidden page becomes visible without leaving", () => {
    const saved = new Map<string, string>();
    const { clue, fire } = visit(saved);
    clue.now("loaded and waiting");
    fire("visibilitychange");
    fire("visibilitychange");
    fire("focus");
    fire("pageshow");
    vi.advanceTimersByTime(3000);
    expect(saved.get("phone-check")).toBe("loaded and waiting, 3 s in");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("does not let a late step update recreate the note after leaving", () => {
    const saved = new Map<string, string>();
    const { clue, leave, back } = visit(saved);
    clue.now("loading");
    leave(true);
    clue.now("loaded and waiting");
    vi.advanceTimersByTime(3000);
    expect(saved.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    back();
    expect(saved.get("phone-check")).toBe("loaded and waiting, 3 s in");
    expect(vi.getTimerCount()).toBe(1);
  });
});

describe("phone check crash notes", () => {
  let saved: Map<string, string>;
  let stateAt: number;
  let refAt: number;
  let states: unknown[];
  let refs: { current: unknown }[];
  const video = { play: vi.fn(async () => {}), srcObject: null };
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  };

  // Keep hook state between explicit renders; exercise the real page handlers and crash-note timer.
  function render() {
    stateAt = refAt = 0;
    const page = PhoneCheck();
    const children = React.Children.toArray(page.props.children).filter(React.isValidElement) as React.ReactElement<{
      children?: React.ReactNode; onClick?: () => Promise<void>; ref?: React.RefObject<unknown>; role?: string;
    }>[];
    children.find((child) => child.type === "video")!.props.ref!.current = video;
    return {
      click: (label: string) => {
        const button = children.find((child) => child.type === "button" && React.Children.toArray(child.props.children).join("").startsWith(label));
        expect(button, `button starting with ${label}`).toBeDefined();
        return button!.props.onClick!();
      },
      text: children.find((child) => child.type === "pre")!.props.children,
      copied: children.find((child) => child.type === "p" && child.props.role === "status")?.props.children,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
    saved = new Map();
    states = [];
    refs = [];
    vi.mocked(React.useRef).mockImplementation((initial) => refs[refAt++] ??= { current: initial });
    vi.mocked(React.useState).mockImplementation((initial?: unknown): [unknown, React.Dispatch<unknown>] => {
      const at = stateAt++;
      if (!(at in states)) states[at] = initial;
      return [states[at], (value: unknown) => { states[at] = value; }];
    });
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("window", { addEventListener: vi.fn() });
    vi.stubGlobal("navigator", {
      userAgent: "test",
      mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) },
      clipboard: { writeText: vi.fn(async () => {}) },
    });
    vi.spyOn(clientModule, "startClient").mockResolvedValue({} as Client);
    vi.spyOn(cameraModule, "followCamera").mockReturnValue({ stop: vi.fn() } as unknown as Camera);
    vi.spyOn(runModule, "measure").mockResolvedValue({} as runModule.Measured);
    vi.spyOn(runModule, "report").mockReturnValue("The results");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(["load", "camera", "measurement"])("records the error screen after a failed %s, even when the page ends later", async (stage) => {
    if (stage === "load") vi.mocked(clientModule.startClient).mockRejectedValue(new Error("load failed"));
    if (stage === "camera") vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(new Error("camera refused"));
    if (stage === "measurement") vi.mocked(runModule.measure).mockRejectedValue(new Error("models stopped"));
    await render().click("Load the models");
    if (stage !== "load") await render().click("Start the");
    expect(render().text).toContain("It stopped:");
    expect(saved.get("phone-check")).toBe("showing an error, 0 s in");
    vi.advanceTimersByTime(12_000);
    // Simulate the browser ending the page without pagehide, then opening it again.
    expect(startClue(storage, window).ended).toBe("showing an error, 12 s in");
  });

  it("keeps the note and text current through loading, camera permission, testing, results and another test", async () => {
    let loaded!: (client: Client) => void;
    vi.mocked(clientModule.startClient).mockReturnValue(new Promise((resolve) => { loaded = resolve; }));
    const loading = render().click("Load the models");
    expect(saved.get("phone-check")).toBe("loading, 0 s in");
    expect(render().text).toBe("Loading.");
    loaded({} as Client);
    await loading;
    expect(saved.get("phone-check")).toBe("loaded and waiting, 0 s in");
    for (let i = 0; i < 2; i++) {
      let permission!: (stream: MediaStream) => void;
      let measured!: (result: runModule.Measured) => void;
      vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(new Promise((resolve) => { permission = resolve; }));
      vi.mocked(runModule.measure).mockReturnValue(new Promise((resolve) => { measured = resolve; }));
      const testing = render().click("Start the");
      expect(saved.get("phone-check")).toBe("starting the camera, 0 s in");
      expect(render().text).toBe("Starting the camera.");
      permission({ getTracks: () => [] } as unknown as MediaStream);
      await vi.advanceTimersByTimeAsync(0);
      expect(saved.get("phone-check")).toBe("testing, 0 s in");
      expect(render().text).toBe("30 seconds left. Move the phone slowly.");
      measured({} as runModule.Measured);
      await testing;
      expect(render().text).toBe("The results");
      expect(saved.get("phone-check")).toBe("showing the results, 0 s in");
      if (i === 1) vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("copy refused"));
      await render().click("Copy the results");
      vi.advanceTimersByTime(2000);
      expect(saved.get("phone-check")).toBe("showing the results, 2 s in");
    }
  });

  it.each([false, true])("does not show an old copy outcome beside new results (failed: %s)", async (failed) => {
    await render().click("Load the models");
    await render().click("Start the");
    let finish!: () => void;
    vi.mocked(navigator.clipboard.writeText).mockReturnValue(new Promise<void>((resolve, reject) => {
      finish = () => failed ? reject(new Error("copy refused")) : resolve();
    }));
    const copying = render().click("Copy the results");
    vi.mocked(runModule.report).mockReturnValue("New results");
    await render().click("Start the");
    finish();
    await copying;
    expect(render().text).toBe("New results");
    expect(render().copied).toBe("");
    expect(saved.get("phone-check")).toBe("showing the results, 0 s in");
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
  async function run(perSecond: number, boxMs: number, tapMs: number, found: number | null | (number | null)[] = 1, print = stored.fingerprint, slowBoxAt = Infinity, phase = 0) {
    const gap = 1000 / perSecond;
    let used = -1;
    const picture = { close: vi.fn() } as unknown as ImageBitmap;
    const camera: Camera = {
      size: "test",
      delivered: () => Math.floor((performance.now() + phase) / gap),
      currentPicture: async () => picture,
      async nextPicture() {
        while (Math.floor((performance.now() + phase) / gap) === used) await wait(1);
        used = Math.floor((performance.now() + phase) / gap);
        return picture;
      },
      stop: () => {},
    };
    let calls = 0;
    const client = { boxes: () => wait(performance.now() >= slowBoxAt ? ((slowBoxAt = Infinity), 2150) : boxMs).then(() => Array.isArray(found) ? found[calls++ % found.length] : found), tap: () => wait(tapMs).then(() => print) } as unknown as Client;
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

  it.each([0, 50])("does not start another box run ahead of a tap due during the camera wait (phase %s)", async (phase) => {
    const { tapTimes } = await run(10, 20, 450, 1, stored.fingerprint, Infinity, phase);
    expect(tapTimes).toHaveLength(14);
    expect(tapTimes).toEqual(new Array(14).fill(450 + phase));
  });

  it.each(["picture", "picture at end", "camera error", "box error", "tap error", "snapshot error"])("keeps collected results after the end: %s", async (late) => {
    const delay = late === "picture at end" ? 30_000 : 30_001;
    const picture = { close: vi.fn() } as unknown as ImageBitmap;
    let frames = 0;
    const camera: Camera = {
      size: "test", delivered: () => frames, stop: () => {},
      currentPicture: async () => {
        if (late === "snapshot error") throw new Error("late snapshot failure");
        return picture;
      },
      nextPicture: async () => {
        if (frames++ > 0 && (late.startsWith("picture") || late === "camera error")) {
          await wait(delay);
          if (late === "camera error") throw new Error("late camera failure");
        }
        return picture;
      },
    };
    const starts: number[] = [];
    const client = {
      boxes: async () => {
        starts.push(performance.now());
        if (starts.length > 1) {
          await wait(delay);
          if (late === "box error") throw new Error("late model failure");
        }
        return 1;
      },
      tap: async () => {
        if (late === "tap error") throw new Error("late tap failure");
        return stored.fingerprint;
      },
    } as unknown as Client;
    const result = measure(client, camera, () => {}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(starts.every((at) => at < 30_000)).toBe(true);
    const measured = await result;
    expect(measured).toHaveProperty("withBoxes", 1);
    expect(measured).toHaveProperty("mostBoxes", 1);
    const brokenTap = late === "tap error" || late === "snapshot error";
    expect(measured).toHaveProperty("tapTimes", brokenTap ? [] : Array.from({ length: 14 }, (_, i) => delay - (i + 1) * 2000));
    if (late.startsWith("picture")) expect(picture.close).toHaveBeenCalledTimes(1);
    if (brokenTap) expect(measured).toHaveProperty("brokenPrints", 14);
  });
});

describe("report", () => {
  const client = (sample: Client["sample"]): Client => ({
    megabytes: 54.96,
    sizeKnown: true,
    seconds: 8,
    halfPrecision: true,
    runtime: "JSPI",
    sample,
    boxes: async () => 0,
    tap: async () => [],
  });
  const measured = { seconds: [12, 9, 11], modelSeconds: [15, 13, 14], boxTimes: [80, 90], tapTimes: [120], mostBoxes: 4, withBoxes: 1, brokenPrints: 0, brokenBoxes: 0, camera: "1280 x 720" };

  it("rejects invalid startup answers even when their comparison would pass", () => {
    const tiny = reference.fingerprint.map((value) => value * 1e-9);
    expect(fingerprintWorks(tiny, reference.fingerprint.length)).toBe(false);
    expect(agreement(tiny, reference.fingerprint)).toBeCloseTo(1);
    const extra: Box[] = [...reference.boxes, [-100, 0.5, 0.5, 0, 0]];
    expect(boxesWork(extra, reference.boxes.length)).toBe(false);
    expect(boxGap(extra, reference.boxes)).toEqual({ score: 0, place: 0 });
    const text = report(client({ fingerprint: tiny, boxes: extra }), measured, undefined, "test");
    expect(text).toContain("Same fingerprint as the Mac: NO");
    expect(text).toContain("Same boxes as the Mac: NO");
  });

  it("says yes only when the phone gives the Mac's answer", () => {
    const right = report(client(reference), measured, undefined, "test");
    expect(right).toContain("Same fingerprint as the Mac: yes");
    expect(right).toContain("Same boxes as the Mac: yes");
    const flipped = { fingerprint: reference.fingerprint.map((v, i) => (i % 2 ? v : -v)), boxes: reference.boxes.map(([score, x, ...rest]): Box => [score, x + 0.3, ...rest]) };
    const broken = { fingerprint: reference.fingerprint.map(() => NaN), boxes: reference.boxes.map((): Box => [NaN, NaN, NaN, NaN, NaN]) };
    for (const sample of [flipped, broken]) {
      const wrong = report(client(sample), measured, undefined, "test");
      expect(wrong).toContain("Same fingerprint as the Mac: NO");
      expect(wrong).toContain("Same boxes as the Mac: NO");
    }
  });

  it("does not call the speed proven when nothing was boxed, or nothing was measured", () => {
    const empty = report(client(reference), { ...measured, mostBoxes: 0, withBoxes: 0, tapTimes: [] }, undefined, "test");
    expect(empty).toContain("NOT PROVEN");
    expect(empty).not.toContain("Goal: 10");
    expect(empty).toContain("From tap to fingerprint, waiting included: not measured");
    expect(empty).not.toContain("NaN");
    const missing = report(client(reference), { ...measured, seconds: [], modelSeconds: [], boxTimes: [], tapTimes: [], mostBoxes: 0, withBoxes: 0 }, undefined, "test");
    expect(missing).toContain("Box updates per second: not measured. NOT PROVEN");
    expect(missing).toContain("Box model runs per second: not measured");
    expect(missing).not.toMatch(/NaN|Infinity|Goal: 10/);
  });

  it("says when the browser hid the download size, and when it ended the page earlier", () => {
    const kept = report({ ...client(reference), sizeKnown: false }, measured, "testing, 12 s in", "test");
    expect(kept).toContain("Loading: size not told by this browser, in 8.0 s");
    expect(kept).toContain("Page ended by the browser before this: testing, 12 s in");
    const fresh = report(client(reference), measured, undefined, "test");
    expect(fresh).toContain("Loading: 55.0 MB reported by this browser, in 8.0 s");
    expect(fresh).not.toContain("page included");
    expect(fresh).toContain("Page ended by the browser before this: no");
  });

  it("shows the middle and the worst second", () => {
    const text = report(client(reference), measured, undefined, "test");
    expect(text).toContain("Box updates per second: 11 (middle), 9 (worst)");
    expect(text).toContain("Box model runs per second: 14 (middle), 13 (worst)");
  });
});
