import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reply } from "../../src/covering/worker";
import models from "../../src/covering/models.json";

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  face: vi.fn(),
  scrfd: vi.fn(),
  plate: vi.fn(),
  encode: vi.fn(),
  draw: vi.fn(),
  fill: vi.fn(),
  readBlock: vi.fn(),
}));

vi.mock("../../src/phone-check/engine", () => ({
  runtime: () => ({ file: "/runtime/test", name: "JSPI" }),
  downloadRuntime: async () => new Blob([]),
  download: mocks.download,
  loadRuntime: async () => ({
    env: { wasm: {} },
    Tensor: class {
      constructor(_type: string, _data: Float32Array, readonly dims: number[]) { }
    },
    InferenceSession: {
      create: async (url: string) => ({ inputNames: ["input"], run: url.includes("yunet") ? mocks.face : url.includes("scrfd") ? mocks.scrfd : mocks.plate }),
    },
  }),
}));
vi.mock("../../src/covering/positions", () => ({ floatPositions: (value: unknown) => value }));

class Canvas {
  constructor(readonly width: number, readonly height: number) { }
  getContext() {
    return {
      canvas: this, setTransform() { }, translate() { }, rotate() { }, drawImage: mocks.draw, fillRect: mocks.fill,
      isContextLost: () => false,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: w === 1 ? mocks.readBlock() : new Uint8Array(4 * w * h).fill(255),
      }),
    };
  }
  convertToBlob = mocks.encode;
}

const tensor = (rows: number, cols: number, value: number) =>
  ({ dims: [1, rows, cols], data: new Float32Array(rows * cols).fill(value) });

function emptyFace({ input }: { input: { dims: number[] } }) {
  const answer: Record<string, ReturnType<typeof tensor>> = {};
  for (const stride of [8, 16, 32]) {
    const count = (input.dims[2]! / stride) ** 2;
    answer["cls_" + stride] = tensor(count, 1, 0.5);
    answer["obj_" + stride] = tensor(count, 1, 0.01);
    answer["bbox_" + stride] = tensor(count, 4, 0);
    answer["kps_" + stride] = tensor(count, 10, 0);
  }
  return answer;
}

function confirmFace(score = 0.01) {
  const answer: Record<string, ReturnType<typeof tensor>> = {};
  for (const stride of [8, 16, 32]) {
    const count = 2 * (640 / stride) ** 2;
    answer["score_" + stride] = tensor(count, 1, 0.01);
    answer["bbox_" + stride] = tensor(count, 4, 1);
  }
  answer.score_32!.data[2 * (5 * 20 + 5)] = score;
  return answer;
}

function candidate() {
  const found = emptyFace({ input: { dims: [1, 3, 640, 640] } });
  found.obj_32!.data[5 * 20 + 5] = 0.25; // sqrt(.5 * .25) was below round one's cutoff
  return found;
}

const clean = () => ({ scores: tensor(300, 1, 0.01), boxes: tensor(300, 4, 0.1) });
const photo = () => ({ width: 2000, height: 1000, close: vi.fn() });
const endpoint = {
  onmessage: vi.fn<(message: { data: ReturnType<typeof photo> | null }) => Promise<void>>(),
  postMessage: vi.fn<(response: Reply) => void>(),
};

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("self", endpoint);
  vi.stubGlobal("OffscreenCanvas", Canvas);
  mocks.download.mockImplementation(async url => url);
  mocks.face.mockImplementation(emptyFace);
  mocks.scrfd.mockImplementation(() => confirmFace());
  mocks.plate.mockImplementation(clean);
  mocks.readBlock.mockReturnValue(new Uint8Array([104, 32, 192, 255]));
  mocks.encode.mockResolvedValue(new Blob(["fresh"], { type: "image/jpeg" }));
  await import("../../src/covering/worker");
});
afterEach(() => { vi.unstubAllGlobals(); });

async function ready() {
  await endpoint.onmessage({ data: null });
  expect(endpoint.postMessage).toHaveBeenLastCalledWith({ kind: "ready" });
  for (const mock of Object.values(mocks)) mock.mockClear();
  endpoint.postMessage.mockClear();
}

describe("worker with made-up tensors and canvas", () => {
  it("checks all pinned downloads and refuses a failed self-test", async () => {
    mocks.plate.mockResolvedValueOnce({});
    await endpoint.onmessage({ data: null });
    for (const spec of Object.values(models)) {
      expect(mocks.download).toHaveBeenCalledWith("/models/" + spec.file, spec.bytes, spec.sha256, expect.any(Function));
    }
    expect(endpoint.postMessage).toHaveBeenLastCalledWith({ kind: "failed" });
    expect(mocks.encode).not.toHaveBeenCalled();
  });

  it("never encodes a crop before all files load", async () => {
    mocks.download.mockRejectedValueOnce(new Error());
    await endpoint.onmessage({ data: null });
    await endpoint.onmessage({ data: photo() });
    expect(endpoint.postMessage.mock.calls).toEqual([[{ kind: "failed" }], [{ kind: "failed" }]]);
    expect(mocks.encode).not.toHaveBeenCalled();
  });

  it("checks all turns before making a new JPEG even when nothing is found", async () => {
    await ready();
    const data = photo();
    await endpoint.onmessage({ data });
    expect(mocks.face).toHaveBeenCalledTimes(8);
    expect(mocks.plate).toHaveBeenCalledTimes(4);
    expect(mocks.draw).toHaveBeenNthCalledWith(1, data, 0, 0, 1000, 500);
    expect(mocks.fill).not.toHaveBeenCalled();
    expect(mocks.encode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "image/jpeg" }));
    expect(endpoint.postMessage).toHaveBeenCalledWith({ kind: "covered", result: { faces: 0, plates: 0, picture: expect.any(Blob) } });
    expect(data.close).toHaveBeenCalledOnce();
  });

  it("confirms a faint face only on the wider close-up and paints it", async () => {
    await ready();
    mocks.face.mockResolvedValueOnce(candidate());
    mocks.scrfd.mockResolvedValueOnce(confirmFace()).mockResolvedValueOnce(confirmFace(0.8));
    await endpoint.onmessage({ data: photo() });
    expect(mocks.scrfd).toHaveBeenCalledTimes(2);
    expect(mocks.fill).toHaveBeenCalledOnce();
    expect(endpoint.postMessage).toHaveBeenLastCalledWith({ kind: "covered", result: { faces: 1, plates: 0, picture: expect.any(Blob) } });
  });

  it("paints a face the first detector is sure of without any close-up", async () => {
    await ready();
    const sure = candidate();
    sure.obj_32!.data[5 * 20 + 5] = 0.9;
    mocks.face.mockResolvedValueOnce(sure);
    await endpoint.onmessage({ data: photo() });
    expect(mocks.scrfd).not.toHaveBeenCalled();
    expect(endpoint.postMessage).toHaveBeenLastCalledWith({ kind: "covered", result: { faces: 1, plates: 0, picture: expect.any(Blob) } });
  });

  it("does not paint a weak candidate after two valid negative close-ups", async () => {
    await ready();
    mocks.face.mockResolvedValueOnce(candidate());
    await endpoint.onmessage({ data: photo() });
    expect(mocks.scrfd).toHaveBeenCalledTimes(2);
    expect(mocks.fill).not.toHaveBeenCalled();
    expect(mocks.encode).toHaveBeenCalledOnce();
  });

  it("covers remaining proposals when the close-up budget runs out", async () => {
    await ready();
    const crowd = candidate();
    for (let column = 1; column <= 9; column++) crowd.obj_32!.data[5 * 20 + column] = 0.25;
    mocks.face.mockResolvedValueOnce(crowd);
    await endpoint.onmessage({ data: photo() });
    expect(mocks.scrfd).toHaveBeenCalledTimes(16);
    expect(mocks.fill).toHaveBeenCalledOnce();
    expect(endpoint.postMessage).toHaveBeenLastCalledWith({ kind: "covered", result: { faces: 1, plates: 0, picture: expect.any(Blob) } });
  });

  it("rejects a missing SCRFD self-test result before accepting any crop", async () => {
    mocks.scrfd.mockResolvedValueOnce({});
    await endpoint.onmessage({ data: null });
    await endpoint.onmessage({ data: photo() });
    expect(endpoint.postMessage.mock.calls).toEqual([[{ kind: "testing" }], [{ kind: "failed" }], [{ kind: "failed" }]]);
    expect(mocks.encode).not.toHaveBeenCalled();
  });

  it("blocks the JPEG if the second close-up is missing, even after a positive first look", async () => {
    await ready();
    mocks.face.mockResolvedValueOnce(candidate());
    mocks.scrfd.mockResolvedValueOnce(confirmFace(0.9)).mockResolvedValueOnce({});
    await endpoint.onmessage({ data: photo() });
    expect(mocks.encode).not.toHaveBeenCalled();
    expect(endpoint.postMessage.mock.calls).toEqual([[{ kind: "failed" }]]);
  });

  it("paints a plate found only in the last turn", async () => {
    await ready();
    const last = clean();
    last.scores.data[0] = 0.8;
    last.boxes.data.set([0.5, 0.25, 0.5, 0.25]);
    for (let i = 0; i < 3; i++) mocks.plate.mockResolvedValueOnce(clean());
    mocks.plate.mockResolvedValueOnce(last);
    await endpoint.onmessage({ data: photo() });
    expect(mocks.fill).toHaveBeenCalledExactlyOnceWith(537, 37, 426, 426);
    expect(mocks.fill.mock.invocationCallOrder[0]).toBeLessThan(mocks.encode.mock.invocationCallOrder[0]!);
  });

  it("refuses a silent paint failure even if the canvas reports no error", async () => {
    await ready();
    const answer = clean();
    answer.scores.data[0] = 0.85;
    mocks.plate.mockResolvedValueOnce(answer);
    mocks.readBlock.mockReturnValueOnce(new Uint8Array([0, 0, 0, 255]));
    await endpoint.onmessage({ data: photo() });
    expect(mocks.fill).toHaveBeenCalledOnce();
    expect(mocks.encode).not.toHaveBeenCalled();
    expect(endpoint.postMessage.mock.calls).toEqual([[{ kind: "failed" }]]);
  });

  for (const failure of ["run", "empty", "close-up", "encode"]) {
    it("discards the entire picture on failure during " + failure, async () => {
      await ready();
      if (failure === "run") mocks.face.mockRejectedValueOnce(new Error());
      if (failure === "empty") mocks.plate.mockResolvedValueOnce({});
      if (failure === "close-up") {
        const uncertain = clean();
        uncertain.scores.data[0] = 0.2;
        mocks.plate.mockResolvedValueOnce(uncertain).mockRejectedValueOnce(new Error());
      }
      if (failure === "encode") mocks.encode.mockRejectedValueOnce(new Error());
      const data = photo();
      await endpoint.onmessage({ data });
      expect(data.close).toHaveBeenCalledOnce();
      expect(endpoint.postMessage.mock.calls).toEqual([[{ kind: "failed" }]]);
      if (failure !== "encode") expect(mocks.encode).not.toHaveBeenCalled();
    });
  }
});
