import type * as Ort from "onnxruntime-web";
import models from "./models.json";
import { boxesWork, megabytesDownloaded, type Box } from "./numbers";

const RUNTIME = "/runtime/ort.webgpu.min.mjs";
const BOX_SIZE = 640;
const PRINT_SIZE = 384;

/** How many things were found, or null when the model gave a useless answer. */
export type Found = number | null;
export type Loaded = { megabytes: number; seconds: number; halfPrecision: boolean };
export type Engine = Awaited<ReturnType<typeof startEngine>>;

async function download(url: string, bytes: number, sha256: string, onBytes: (count: number) => void) {
  const answer = await fetch(url);
  if (!answer.ok || !answer.body) throw new Error(`${url} answered ${answer.status}`);
  const data = new Uint8Array(bytes);
  let at = 0;
  const reader = answer.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    if (at + part.value.length > bytes) throw new Error(`${url} is larger than expected`);
    data.set(part.value, at);
    at += part.value.length;
    onBytes(part.value.length);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data.subarray(0, at)));
  if (Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !== sha256) throw new Error(`${url} does not match its SHA-256`);
  return data;
}

function only(tensor: Ort.Tensor | undefined) {
  if (!tensor) throw new Error("the model gave no answer");
  return tensor;
}

/** Fixed made-up pictures. Every device should give the same answers for them as the Mac did. */
export const madeUp = {
  fingerprint: () => Float32Array.from({ length: 3 * PRINT_SIZE * PRINT_SIZE }, (_, i) => Math.sin(i / 97)),
  boxes: () => Float32Array.from({ length: 3 * BOX_SIZE * BOX_SIZE }, (_, i) => 0.5 + 0.5 * Math.sin(i / 97)),
};

export type Sample = { fingerprint: number[]; boxes: Box[] };

/** Loads both models on the graphics chip. Works in a worker and on the page itself. */
export async function startEngine(onProgress: (megabytes: number) => void) {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter();
  if (!adapter) throw new Error("no access to the graphics chip (WebGPU) here");

  const began = performance.now();
  const ort: typeof Ort = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ RUNTIME);
  ort.env.wasm.wasmPaths = "/runtime/";
  ort.env.wasm.numThreads = 1;
  let received = 0;
  const count = (bytes: number) => onProgress((received += bytes) / 1e6);
  const open = async (model: { file: string; bytes: number; sha256: string }) =>
    ort.InferenceSession.create(await download(`/models/${model.file}`, model.bytes, model.sha256, count), { executionProviders: ["webgpu"] });
  // One after the other, so the phone never holds both files twice.
  const boxes = await open(models.boxes);
  const fingerprint = await open(models.fingerprint);

  const canvases = new Map<number, OffscreenCanvasRenderingContext2D>();
  function pixels(frame: ImageBitmap, size: number, crop: { x: number; y: number; w: number; h: number }, scale: number, shift: number) {
    let context = canvases.get(size);
    if (!context) {
      const made = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
      if (!made) throw new Error("no canvas here");
      canvases.set(size, (context = made));
    }
    context.drawImage(frame, crop.x, crop.y, crop.w, crop.h, 0, 0, size, size);
    const from = context.getImageData(0, 0, size, size).data;
    const area = size * size;
    const to = new Float32Array(3 * area);
    for (let i = 0; i < area; i++) {
      to[i] = from[i * 4]! * scale + shift;
      to[area + i] = from[i * 4 + 1]! * scale + shift;
      to[2 * area + i] = from[i * 4 + 2]! * scale + shift;
    }
    return new ort.Tensor("float32", to, [1, 3, size, size]);
  }

  async function print(picture: Ort.Tensor) {
    return Array.from(only((await fingerprint.run({ pixel_values: picture })).embeds).data as Float32Array);
  }
  /** Every possible box, surest first. A score above 0 means more than 50% sure. */
  async function allBoxes(picture: Ort.Tensor): Promise<Box[]> {
    const answer = await boxes.run({ pixel_values: picture });
    const logits = only(answer.logits);
    const places = only(answer.pred_boxes).data as Float32Array;
    const [, rows = 0, kinds = 0] = logits.dims;
    const scores = logits.data as Float32Array;
    const found: Box[] = [];
    for (let row = 0; row < rows; row++) {
      let best = -Infinity;
      for (let kind = 0; kind < kinds; kind++) best = Math.max(best, scores[row * kinds + kind]!);
      found.push([best, places[row * 4]!, places[row * 4 + 1]!, places[row * 4 + 2]!, places[row * 4 + 3]!]);
    }
    return found.sort((a, b) => b[0] - a[0]);
  }
  async function findBoxes(frame: ImageBitmap): Promise<Found> {
    const all = { x: 0, y: 0, w: frame.width, h: frame.height };
    const found = await allBoxes(pixels(frame, BOX_SIZE, all, 1 / 255, 0));
    return boxesWork(found) ? found.filter(([score]) => score > 0).length : null;
  }

  // The first run of each model is slow, because the graphics chip prepares itself.
  const sample: Sample = {
    boxes: (await allBoxes(new ort.Tensor("float32", madeUp.boxes(), [1, 3, BOX_SIZE, BOX_SIZE]))).slice(0, 50),
    fingerprint: await print(new ort.Tensor("float32", madeUp.fingerprint(), [1, 3, PRINT_SIZE, PRINT_SIZE])),
  };

  const loaded: Loaded = {
    megabytes: megabytesDownloaded(performance),
    seconds: (performance.now() - began) / 1000,
    halfPrecision: adapter.features.has("shader-f16"),
  };
  return {
    loaded,
    sample,
    findBoxes,
    /** Fingerprint of the middle of the frame, as if someone had tapped it. */
    tap(frame: ImageBitmap) {
      const side = Math.min(frame.width, frame.height) / 2;
      const crop = { x: (frame.width - side) / 2, y: (frame.height - side) / 2, w: side, h: side };
      return print(pixels(frame, PRINT_SIZE, crop, 1 / 127.5, -1));
    },
  };
}
