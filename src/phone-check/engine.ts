import type * as Ort from "onnxruntime-web";
import models from "./models.json";
import { BOX_ROWS, boxesWork, percentile, type Box } from "./numbers";

/**
 * Safari's memory runs away with the older way of pausing WebAssembly ("asyncify") until it ends the page
 * (WebKit bug 304810). The newer way, JSPI, came with Safari 27.
 */
export const runtime = () => ("Suspending" in WebAssembly ? { name: "JSPI", file: "/runtime/ort.jspi.min.mjs" } : { name: "asyncify", file: "/runtime/ort.webgpu.min.mjs" });
// On 257 labelled photos, 448 finds as many things as the model's own 640, with half the work.
const BOX_SIZE = 448;
const SPEED_SIZES = [BOX_SIZE, 384, 320];
const PRINT_SIZE = 384;

/** How many things were found, or null when the model gave a useless answer. */
export type Found = number | null;
/** How long the box model alone takes for a picture of this size. */
export type Speed = { size: number; ms: number };
export type Engine = Awaited<ReturnType<typeof startEngine>>;

export async function download(url: string, bytes: number, sha256: string, onProgress: OnProgress) {
  const answer = await fetch(url);
  if (answer.status === 404) throw new Error(`${url} is missing. Run node scripts/get-models.mjs, then reload the page.`);
  if (!answer.ok || !answer.body) throw new Error(`${url} answered ${answer.status}`);
  const data = new Uint8Array(bytes);
  let at = 0;
  const reader = answer.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    if (at + part.value.length > bytes) throw new Error(`${url} is larger than expected`);
    data.set(part.value, at);
    at += part.value.length;
    onProgress(url, part.value.length);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data.subarray(0, at)));
  if (Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !== sha256) throw new Error(`${url} does not match its SHA-256`);
  return data;
}

function only(tensor: Ort.Tensor | undefined) {
  if (!tensor) throw new Error("the model gave no answer");
  return tensor;
}

export async function loadRuntime(file: string): Promise<typeof Ort> {
  try {
    return await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ file);
  } catch (error) {
    throw new Error(`${file} did not load (${error instanceof Error ? error.message : error}). On a new local copy, run node scripts/get-models.mjs, then reload the page.`);
  }
}

/** Fixed made-up pictures. Every device should give the same answers for them as the Mac did. */
export const madeUp = {
  fingerprint: () => Float32Array.from({ length: 3 * PRINT_SIZE * PRINT_SIZE }, (_, i) => Math.sin(i / 97)),
  boxes: (size = BOX_SIZE) => Float32Array.from({ length: 3 * size * size }, (_, i) => 0.5 + 0.5 * Math.sin(i / 97)),
};

/** Called with each piece of a model file as it arrives. */
export type OnProgress = (url: string, bytes: number) => void;
export type Sample = { fingerprint: number[]; boxes: Box[] };

/** Loads both models on the graphics chip. Works in a worker and on the page itself. */
export async function startEngine(onProgress: OnProgress) {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter();
  if (!adapter) throw new Error("no access to the graphics chip (WebGPU) here");

  const ort = await loadRuntime(runtime().file);
  ort.env.wasm.wasmPaths = "/runtime/";
  ort.env.wasm.numThreads = 1;
  const open = async (model: { file: string; bytes: number; sha256: string }) =>
    ort.InferenceSession.create(await download(`/models/${model.file}`, model.bytes, model.sha256, onProgress), { executionProviders: ["webgpu"] });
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
    return boxesWork(found, BOX_ROWS) ? found.filter(([score]) => score > 0).length : null;
  }

  // The first run of each model is slow, because the graphics chip prepares itself.
  const sampleBoxes = await allBoxes(new ort.Tensor("float32", madeUp.boxes(), [1, 3, BOX_SIZE, BOX_SIZE]));
  const sample: Sample = {
    boxes: sampleBoxes,
    fingerprint: await print(new ort.Tensor("float32", madeUp.fingerprint(), [1, 3, PRINT_SIZE, PRINT_SIZE])),
  };

  return {
    halfPrecision: adapter.features.has("shader-f16"),
    runtime: runtime().name,
    sample,
    findBoxes,
    /** The box model alone, without the camera, so we know what a smaller picture would gain. */
    async speeds(): Promise<Speed[]> {
      const speeds: Speed[] = [];
      for (const size of SPEED_SIZES) {
        const picture = new ort.Tensor("float32", madeUp.boxes(size), [1, 3, size, size]);
        await allBoxes(picture); // The first run of a new size is slow.
        const times: number[] = [];
        for (let i = 0; i < 5; i++) {
          const began = performance.now();
          await allBoxes(picture);
          times.push(performance.now() - began);
        }
        speeds.push({ size, ms: percentile(times, 0.5) });
      }
      return speeds;
    },
    /** Fingerprint of the middle of the frame, as if someone had tapped it. */
    tap(frame: ImageBitmap) {
      const side = Math.min(frame.width, frame.height) / 2;
      const crop = { x: (frame.width - side) / 2, y: (frame.height - side) / 2, w: side, h: side };
      return print(pixels(frame, PRINT_SIZE, crop, 1 / 127.5, -1));
    },
  };
}
