import type * as Ort from "onnxruntime-web";
import type { Models } from "./eyes";
import models from "./models.json";
import { fingerprintWorks } from "@/catalogue/fingerprint";
import { BOX_ROWS, boxesWork, type ModelBox } from "./numbers";
import { readRows, type Box, type Row } from "./things";

/**
 * Safari's memory runs away with the older way of pausing WebAssembly ("asyncify") until it ends the page
 * (WebKit bug 304810). The newer way, JSPI, came with Safari 27.
 */
export const runtime = () => ("Suspending" in WebAssembly ? { name: "JSPI", file: "/runtime/ort.jspi.min.mjs" } : { name: "asyncify", file: "/runtime/ort.webgpu.min.mjs" });
// On 257 labelled photos, 448 finds as many things as the model's own 640, with half the work.
const BOX_SIZE = 448;
const PRINT_SIZE = 384;

/** How many things were found, or null when the model gave a useless answer. */
export type Found = number | null;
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
    onProgress(part.value.length);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data.subarray(0, at)));
  if (Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !== sha256) throw new Error(`${url} does not match its SHA-256`);
  return data;
}

function only(tensor: Ort.Tensor | undefined) {
  if (!tensor) throw new Error("the model gave no answer");
  return tensor;
}

/** Read runtime files ourselves so a slow, moving download keeps the loading timeout alive. */
export async function downloadRuntime(file: string, onProgress: OnProgress): Promise<Blob> {
  const answer = await fetch(file);
  if (!answer.ok || !answer.body) throw new Error(`${file} answered ${answer.status}`);
  const reader = answer.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(new Uint8Array(part.value));
    onProgress(part.value.length);
  }
  return new Blob(parts, { type: file.endsWith(".wasm") ? "application/wasm" : "text/javascript" });
}

export async function loadRuntime(file: string, onProgress: OnProgress = () => {}): Promise<typeof Ort> {
  let url: string | undefined;
  try {
    url = URL.createObjectURL(await downloadRuntime(file, onProgress));
    return await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
  } catch (error) {
    throw new Error(`${file} did not load (${error instanceof Error ? error.message : error}). On a new local copy, run node scripts/get-models.mjs, then reload the page.`);
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/** Fixed made-up pictures. Every device should give the same answers for them as the Mac did. */
export const madeUp = {
  fingerprint: () => Float32Array.from({ length: 3 * PRINT_SIZE * PRINT_SIZE }, (_, i) => Math.sin(i / 97)),
  boxes: () => Float32Array.from({ length: 3 * BOX_SIZE * BOX_SIZE }, (_, i) => 0.5 + 0.5 * Math.sin(i / 97)),
};

/** Called with the size of each piece of a runtime or model file as it arrives. */
export type OnProgress = (bytes: number) => void;
export type Sample = { fingerprint: number[]; boxes: ModelBox[] };

/** Loads both models on the graphics chip. Made for a worker, but nothing here needs one. */
export async function startEngine(onProgress: OnProgress) {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter();
  if (!adapter) throw new Error("no access to the graphics chip (WebGPU) here");

  const ort = await loadRuntime(runtime().file, onProgress);
  ort.env.wasm.numThreads = 1;
  const open = async (model: { file: string; bytes: number; sha256: string }) =>
    ort.InferenceSession.create(await download(`/models/${model.file}`, model.bytes, model.sha256, onProgress), { executionProviders: ["webgpu"] });
  // One after the other, so the phone never holds both files twice.
  const base = `/runtime/ort-wasm-simd-threaded.${runtime().name === "JSPI" ? "jspi" : "asyncify"}`;
  const glue = URL.createObjectURL(await downloadRuntime(`${base}.mjs`, onProgress));
  let boxes: Ort.InferenceSession;
  try {
    ort.env.wasm.wasmPaths = { mjs: glue };
    ort.env.wasm.wasmBinary = await (await downloadRuntime(`${base}.wasm`, onProgress)).arrayBuffer();
    boxes = await open(models.boxes);
  } finally {
    URL.revokeObjectURL(glue);
    ort.env.wasm.wasmBinary = undefined;
  }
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
  async function allRows(picture: Ort.Tensor): Promise<Row[]> {
    const answer = await boxes.run({ pixel_values: picture });
    const logits = only(answer.logits);
    const places = only(answer.pred_boxes).data as Float32Array;
    const [, rows = 0, kinds = 0] = logits.dims;
    return readRows(logits.data as Float32Array, places, rows, kinds);
  }
  const allBoxes = async (picture: Ort.Tensor): Promise<ModelBox[]> => (await allRows(picture)).map(({ box }) => box);
  /** A part given as shares of the picture, in its pixels: whole ones, and at least one. */
  function pixelsOf(frame: ImageBitmap, part: Box) {
    const [x, y] = [Math.min(frame.width - 1, Math.floor(part.x * frame.width)), Math.min(frame.height - 1, Math.floor(part.y * frame.height))];
    return { x, y, w: Math.max(1, Math.min(frame.width, Math.ceil((part.x + part.w) * frame.width)) - x), h: Math.max(1, Math.min(frame.height, Math.ceil((part.y + part.h) * frame.height)) - y) };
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
    /** Fingerprint of the middle of the frame, as if someone had tapped it. */
    tap(frame: ImageBitmap) {
      const side = Math.min(frame.width, frame.height) / 2;
      const crop = { x: (frame.width - side) / 2, y: (frame.height - side) / 2, w: side, h: side };
      return print(pixels(frame, PRINT_SIZE, crop, 1 / 127.5, -1));
    },
    /** What the camera screen needs. A useless answer is an error here, never an empty picture or a wrong match. */
    models: {
      async find(frame: ImageBitmap, part: Box) {
        const rows = await allRows(pixels(frame, BOX_SIZE, pixelsOf(frame, part), 1 / 255, 0));
        if (!boxesWork(rows.map(({ box }) => box), BOX_ROWS)) throw new Error("the box model gave a useless answer");
        return rows;
      },
      /** The part is stretched to a square, as the makers of the model do. Reference pictures need the same. */
      async print(frame: ImageBitmap, part: Box) {
        const numbers = await print(pixels(frame, PRINT_SIZE, pixelsOf(frame, part), 1 / 127.5, -1));
        if (!fingerprintWorks(numbers, 512)) throw new Error("the fingerprint model gave a useless answer");
        return numbers;
      },
      cut(frame: ImageBitmap, part: Box) {
        const { x, y, w, h } = pixelsOf(frame, part);
        return createImageBitmap(frame, x, y, w, h);
      },
    } satisfies Models<ImageBitmap>,
  };
}
