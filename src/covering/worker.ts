import { floatPositions } from "./positions";
import { download, downloadRuntime, loadRuntime, runtime } from "../phone-check/engine";
import { faces, fromZoom, grow, join, plates, undoTurn, type Box } from "./answers";
import models from "./models.json";

export type Result = { picture: Blob; faces: number; plates: number };
export type Reply = { kind: "progress"; bytes: number } | { kind: "testing" | "ready" | "failed" } | { kind: "covered"; result: Result };
const reply = (message: Reply) => self.postMessage(message);

function canvas(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error("Canvas unavailable");
  return ctx;
}

async function load() {
  const progress = (bytes: number) => reply({ kind: "progress", bytes });
  const ort = await loadRuntime(runtime().file, progress);
  const wasm = ort.env.wasm;
  wasm.numThreads = 1;
  const base = "/runtime/ort-wasm-simd-threaded." + (runtime().name === "JSPI" ? "jspi" : "asyncify");
  const glue = URL.createObjectURL(await downloadRuntime(base + ".mjs", progress));
  async function open(model: typeof models.plate) {
    const data = await download("/models/" + model.file, model.bytes, model.sha256, progress);
    const weights = model === models.plate ? await floatPositions(data) : data;
    return ort.InferenceSession.create(weights, { executionProviders: ["wasm"] });
  }
  try {
    wasm.wasmPaths = { mjs: glue };
    wasm.wasmBinary = await (await downloadRuntime(base + ".wasm", progress)).arrayBuffer();
    const sessions = { yunet: await open(models.yunet), plate: await open(models.plate) };
    return { ort, sessions };
  } finally {
    URL.revokeObjectURL(glue);
    wasm.wasmBinary = undefined;
  }
}

async function start() {
  const { ort, sessions } = await load();
  async function detect(source: OffscreenCanvas, kind: keyof typeof sessions, turn: number, size = 640, zoom = false): Promise<Box[]> {
    const ctx = canvas(size, size);
    const scale = size / Math.max(source.width, source.height);
    const w = kind === "plate" ? size : Math.max(1, Math.round(source.width * scale));
    const h = kind === "plate" ? size : Math.max(1, Math.round(source.height * scale));
    const width = turn % 2 ? h : w, height = turn % 2 ? w : h;
    ctx.translate(turn === 1 || turn === 2 ? width : 0, turn >= 2 ? height : 0);
    ctx.rotate(turn * Math.PI / 2);
    ctx.drawImage(source, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, size, size).data;
    // Some browsers lack isContextLost. A valid opaque readback always has alpha.
    if (ctx.isContextLost?.() || rgba[3] !== 255) throw new Error("Lost input");
    const area = size * size;
    const input = new Float32Array(area * 3);
    for (let i = 0; i < area; i++) {
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      if (kind === "plate") {
        input[i] = r / 255;
        input[area + i] = g / 255;
        input[area * 2 + i] = b / 255;
      } else {
        input[i] = b;
        input[area + i] = g;
        input[area * 2 + i] = r;
      }
    }
    const session = sessions[kind];
    const output = await session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", input, [1, 3, size, size]) });
    if (kind === "yunet") {
      return faces(output, size, width, height).map(hit => undoTurn(hit, turn));
    }
    const result = plates(output);
    const found = result.found.map(hit => undoTurn(hit, turn));
    if (!zoom && result.zoom) {
      const { x, y } = result.zoom;
      const close = canvas(size, size);
      close.drawImage(ctx.canvas, x * size, y * size, size / 2, size / 2, 0, 0, size, size);
      if (close.isContextLost?.()) throw new Error("Lost close-up");
      for (const b of await detect(close.canvas, kind, 0, size, true)) {
        found.push(undoTurn(fromZoom(b, result.zoom), turn));
      }
    }
    return found;
  }

  reply({ kind: "testing" });
  const sample = canvas(128, 128);
  sample.fillStyle = "white";
  sample.fillRect(32, 32, 64, 64);
  await detect(sample.canvas, "yunet", 0);
  await detect(sample.canvas, "yunet", 0, 320);
  await detect(sample.canvas, "plate", 0);

  return async (crop: ImageBitmap): Promise<Result> => {
    if (!crop.width || !crop.height) throw new Error("Empty crop");
    const scale = Math.min(1, 1000 / Math.max(crop.width, crop.height));
    const width = Math.max(1, Math.round(scale * crop.width));
    const height = Math.max(1, Math.round(scale * crop.height));
    const ctx = canvas(width, height);
    ctx.drawImage(crop, 0, 0, width, height);
    const people: Box[] = [], tags: Box[] = [];
    for (let turn = 0; turn < 4; turn++) {
      people.push(...await detect(ctx.canvas, "yunet", turn));
      people.push(...await detect(ctx.canvas, "yunet", turn, 320));
      tags.push(...await detect(ctx.canvas, "plate", turn));
    }
    function paint(boxes: Box[]) {
      const merged = join(boxes);
      ctx.fillStyle = "#6820c0";
      for (const box of merged) {
        const { left, top, right, bottom } = grow(box, 0.35, width, height);
        ctx.fillRect(left, top, right - left, bottom - top);
        const pixel = ctx.getImageData(left, top, 1, 1).data;
        if (pixel[0] !== 104 || pixel[1] !== 32 || pixel[2] !== 192 || pixel[3] !== 255) {
          throw new Error("Cover was not drawn");
        }
      }
      return merged.length;
    }
    const counts = { faces: paint(people), plates: paint(tags) };
    if (ctx.isContextLost?.()) throw new Error("Lost picture");
    const picture = await ctx.canvas.convertToBlob({ type: "image/jpeg", quality: 0.93 });
    if (ctx.isContextLost?.()) throw new Error("Lost picture");
    return { picture, ...counts };
  };
}

let cover: Awaited<ReturnType<typeof start>> | undefined;
self.onmessage = async ({ data }: MessageEvent<ImageBitmap | null>) => {
  try {
    if (data === null) {
      cover = await start();
      reply({ kind: "ready" });
    } else if (cover) {
      reply({ kind: "covered", result: await cover(data) });
    } else reply({ kind: "failed" });
  } catch {
    reply({ kind: "failed" });
  } finally {
    data?.close();
  }
};
