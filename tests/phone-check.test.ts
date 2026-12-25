import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followCamera, type Camera } from "../src/phone-check/camera";
import { startClient, type Client } from "../src/phone-check/client";
import * as engine from "../src/phone-check/engine";
import { agreement, boxesWork, boxGap, fingerprintWorks, megabytesDownloaded, percentile, updatesPerSecond, type Box } from "../src/phone-check/numbers";
import stored from "../src/phone-check/reference.json";
import { measure, report } from "../src/phone-check/run";
import type { Answer } from "../src/phone-check/worker";

const reference = { fingerprint: stored.fingerprint, boxes: stored.boxes as Box[] };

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
  it("knows boxes that cannot be drawn", () => {
    expect(boxesWork([[2, 0.5, 0.5, 0.1, 0.1], [-4, 0.5, 0.5, 0, 0]])).toBe(true);
    expect(boxesWork([[2, NaN, NaN, NaN, NaN]])).toBe(false);
    expect(boxesWork([[2, 0.5, 0.5, 0, 0.1]])).toBe(false);
    expect(boxesWork([])).toBe(false);
  });
  it("knows fingerprints that match nothing", () => {
    expect(fingerprintWorks([0, 0.2])).toBe(true);
    expect(fingerprintWorks([0, 0])).toBe(false);
    expect(fingerprintWorks([NaN, 0.2])).toBe(false);
    expect(fingerprintWorks([])).toBe(false);
  });
});

describe("startClient", () => {
  afterEach(() => void (vi.unstubAllGlobals(), vi.restoreAllMocks()));
  it("counts what a failed worker downloaded before the page tried again", async () => {
    vi.stubGlobal("Worker", class {
      onmessage?: (event: { data: Answer }) => void;
      terminate() {}
      postMessage({ id }: { id: number }) {
        this.onmessage?.({ data: { progress: 16 } });
        setTimeout(() => this.onmessage?.({ data: { id, error: "no graphics chip", megabytes: 21 } }), 30);
      }
    });
    const loaded = { megabytes: 51, seconds: 0, halfPrecision: true };
    vi.spyOn(engine, "startEngine").mockResolvedValue({ loaded, sample: reference, findBoxes: async () => 0, tap: async () => [] });
    const { client, workerError } = await startClient(() => {});
    expect(workerError).toBe("no graphics chip");
    expect(client.where).toBe("page");
    expect(client.loaded.megabytes).toBe(72);
    expect(client.loaded.seconds).toBeGreaterThan(0.025);
  });
});

describe("megabytesDownloaded", () => {
  it("counts the page itself and everything it loaded", () => {
    const entries: Record<string, object[]> = { navigation: [{ encodedBodySize: 1e6 }], resource: [{ encodedBodySize: 2e6 }, { encodedBodySize: 5e5 }, {}] };
    expect(megabytesDownloaded({ getEntriesByType: (type) => entries[type] ?? [] })).toBeCloseTo(3.5);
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
  async function run(perSecond: number, boxMs: number, tapMs: number, found: number | null = 1, print = [1]) {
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
    const client = { boxes: () => wait(boxMs).then(() => found), tap: () => wait(tapMs).then(() => print) } as unknown as Client;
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
    loaded: { megabytes: 54.96, seconds: 8, halfPrecision: true },
    sample,
    boxes: async () => 0,
    tap: async () => [],
  });
  const measured = { seconds: [12, 9, 11], boxTimes: [80, 90], tapTimes: [120], mostBoxes: 4, brokenPrints: 0, brokenBoxes: 0, camera: "1280 x 720" };

  it("says yes only when the phone gives the Mac's answer", () => {
    const right = report(client(reference), undefined, measured, "test");
    expect(right).toContain("Same fingerprint as the Mac: yes");
    expect(right).toContain("Same boxes as the Mac: yes");
    const flipped = { fingerprint: reference.fingerprint.map((v, i) => (i % 2 ? v : -v)), boxes: reference.boxes.map(([score, x, ...rest]): Box => [score, x + 0.3, ...rest]) };
    const broken = { fingerprint: reference.fingerprint.map(() => NaN), boxes: reference.boxes.map((): Box => [NaN, NaN, NaN, NaN, NaN]) };
    for (const sample of [flipped, broken]) {
      const wrong = report(client(sample), undefined, measured, "test");
      expect(wrong).toContain("Same fingerprint as the Mac: NO");
      expect(wrong).toContain("Same boxes as the Mac: NO");
    }
  });

  it("shows the middle and the worst second, and why the worker failed", () => {
    const text = report(client(reference), "no graphics chip", measured, "test");
    expect(text).toContain("Box updates per second: 11 (middle), 9 (worst)");
    expect(text).toContain("worker failed: no graphics chip");
  });
});
