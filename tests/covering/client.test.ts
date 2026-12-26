import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startCovering } from "../../src/covering";
import { download } from "../../src/phone-check/engine";

let worker: TestWorker;
class TestWorker {
  onmessage!: (event: { data: unknown }) => void;
  onmessageerror!: () => void;
  onerror!: () => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  reply(data: unknown) { this.onmessage({ data }); }
}

const crop = () => ({ width: 80, height: 40, close: vi.fn() }) as unknown as ImageBitmap;
const result = { faces: 1, plates: 2, picture: new Blob(["checked"], { type: "image/jpeg" }) };

function start() {
  const loading = startCovering(vi.fn());
  worker.reply({ kind: "testing" });
  worker.reply({ kind: "ready" });
  return loading;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", vi.fn(function() { worker = new TestWorker(); return worker; }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("failed checks never give the caller a picture", () => {
  it("rejects a missing file and one with a different SHA-256", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2]))));
    await expect(download("/models/test", 2, "wrong", vi.fn())).rejects.toThrow(/missing/);
    await expect(download("/models/test", 2, "wrong", vi.fn())).rejects.toThrow(/SHA-256/);
  });

  it("rejects a failed load and stops the worker", async () => {
    const loading = startCovering(vi.fn());
    worker.reply({ kind: "failed" });
    await expect(loading).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("gives a moving download another minute, then limits the self-test to five seconds", async () => {
    const progress = vi.fn();
    const loading = startCovering(progress);
    vi.advanceTimersByTime(59_000);
    worker.reply({ kind: "progress", bytes: 32 });
    expect(progress).toHaveBeenCalledWith(32);
    vi.advanceTimersByTime(59_000);
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.reply({ kind: "testing" });
    vi.advanceTimersByTime(5_000);
    await expect(loading).rejects.toThrow();
  });

  for (const [reason, response] of Object.entries({
    failed: { kind: "failed" },
    empty: undefined,
    missing: { kind: "covered" },
    invalid: { kind: "covered", result: { ...result, faces: -1 } },
    emptyJPEG: { kind: "covered", result: { ...result, picture: new Blob([], { type: "image/jpeg" }) } },
    wrongType: { kind: "covered", result: { ...result, picture: new Blob(["bad"]) } },
  })) {
    it("rejects a " + reason + " reply and all later calls", async () => {
      const tool = await start();
      const run = tool.cover(crop());
      worker.reply(response);
      await expect(run).rejects.toThrow();
      await expect(tool.cover(crop())).rejects.toThrow();
      expect(worker.terminate).toHaveBeenCalledOnce();
    });
  }

  it("refuses a late result even if the page was suspended before its timer ran", async () => {
    const tool = await start();
    const run = tool.cover(crop());
    const clock = vi.spyOn(performance, "now").mockReturnValue(5001);
    worker.reply({ kind: "covered", result });
    clock.mockRestore();
    await expect(run).rejects.toThrow();
  });

  it("stops a hung picture and discards a late result", async () => {
    const tool = await start();
    const run = tool.cover(crop());
    vi.advanceTimersByTime(5_000);
    worker.reply({ kind: "covered", result });
    await expect(run).rejects.toThrow();
  });

  it("refuses an empty crop", async () => {
    const tool = await start();
    await expect(tool.cover({ ...crop(), width: 0 } as ImageBitmap)).rejects.toThrow();
  });

  it("rejects on a worker crash, decoding error or explicit stop", async () => {
    for (const failure of ["onerror", "onmessageerror", "stop"] as const) {
      const tool = await start();
      const run = tool.cover(crop());
      if (failure === "stop") tool.stop();
      else worker[failure]();
      await expect(run).rejects.toThrow();
      tool.stop();
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  });

  it("transfers the crop and cannot confuse two overlapping requests", async () => {
    const tool = await start();
    const bitmap = crop();
    const first = tool.cover(bitmap);
    expect(worker.postMessage).toHaveBeenLastCalledWith(bitmap, [bitmap]);
    await expect(tool.cover(crop())).rejects.toThrow();
    worker.reply({ kind: "covered", result });
    await expect(first).resolves.toEqual(result);
    tool.stop();
  });
});
