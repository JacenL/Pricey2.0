// Offline approximation for tuning where Chrome can't launch. The production
// inference, painting and JPEG checks run against a small software canvas.
// Resampling and JPEG encoding differ from Chrome. Never use for acceptance.
import { createRequire, registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import { isMainThread, Worker, parentPort } from "node:worker_threads";
import ort from "onnxruntime-web";
import models from "../../src/covering/models.json" with { type: "json" };
import { floatPositions } from "../../src/covering/positions.ts";
import { region, score } from "./scoring.ts";
import { views } from "./views.ts";
import { report, times } from "./report.mjs";

const require = createRequire(import.meta.url);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");
sharp.cache(false);
sharp.concurrency(1);
const root = process.argv[2];
// For a separate single-worker timing check, sample every ninth view.
// The stride cycles through all four rotations and includes each view type.
const timing = process.argv.includes("--timing");
const all = views(root, process.argv[3] === "--timing" ? undefined : process.argv[3]);
const list = timing ? all.filter((_, i) => i % 9 === 0) : all;

class Canvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.canvas = this;
    this.data = new Uint8ClampedArray(width * height * 4);
    for (let p = 3; p < this.data.length; p += 4) this.data[p] = 255;
    this.translate(0, 0);
    this.turn = 0;
  }
  getContext() { return this; }
  translate(x, y) { this.x = x; this.y = y; }
  setTransform(a, b, c, d, x, y) {
    if (a !== 1 || b || c || d !== 1) throw new Error("Unsupported transform");
    this.translate(x, y);
  }
  rotate(angle) { this.turn = Math.round(angle * 2 / Math.PI); }
  drawImage(source, ...args) {
    const [sx, sy, sw, sh, dx, dy, w, h] = args.length === 4 ? [0, 0, source.width, source.height, ...args] : args;
    const D = this.data, S = source.data, W = source.width, H = source.height;
    const t = this.turn;
    const left = this.x + [dx, -dy - h, -dx - w, dy][t];
    const top = this.y + [dy, dx, -dy - h, -dx - w][t];
    for (let j = 0; j < h; j++) {
      const y = sy + (j + .5) * sh / h;
      if (y < 0 || y >= H) continue;
      const v = Math.max(0, Math.min(H - 1, y - .5));
      const y0 = Math.floor(v), fy = v - y0;
      const stride = y0 + 1 < H ? 4 * W : 0;
      for (let i = 0; i < w; i++) {
        const x = sx + (i + .5) * sw / w;
        if (x < 0 || x >= W) continue;
        const u = Math.max(0, Math.min(W - 1, x - .5));
        const x0 = Math.floor(u), fx = u - x0;
        const a = 4 * (y0 * W + x0), b = x0 + 1 < W ? a + 4 : a;
        const col = t === 0 ? i : t === 1 ? h - 1 - j : t === 2 ? w - 1 - i : j;
        const row = t === 0 ? j : t === 1 ? i : t === 2 ? h - 1 - j : w - 1 - i;
        const at = 4 * ((top + row) * this.width + left + col);
        for (let k = 0; k < 3; k++) {
          D[at + k] = (1 - fy) * ((1 - fx) * S[a + k] + fx * S[b + k]) +
            fy * ((1 - fx) * S[a + stride + k] + fx * S[b + stride + k]);
        }
      }
    }
  }
  fillRect(x, y, w, h) {
    const color = this.fillStyle === "white" ? [255, 255, 255] : this.fillStyle.slice(1).match(/../g).map(n => parseInt(n, 16));
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.data.set(color, (j * this.width + i) * 4);
  }
  getImageData(x, y, w, h) {
    if (w === this.width && h === this.height) return this;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) {
      const at = ((y + j) * this.width + x) * 4;
      data.set(this.data.subarray(at, at + w * 4), j * w * 4);
    }
    return { data };
  }
  async convertToBlob({ type, quality }) {
    const raw = { width: this.width, height: this.height, channels: 4 };
    const bytes = await sharp(this.data, { raw }).jpeg({ quality: Math.round(quality * 100), chromaSubsampling: "4:4:4" }).toBuffer();
    return new Blob([bytes], { type });
  }
}

async function load() {
  globalThis.OffscreenCanvas = Canvas;
  ort.env.wasm.numThreads = 1;
  const sessions = {};
  for (const [key, model] of Object.entries(models)) {
    const bytes = new Uint8Array(readFileSync(join(root, "../files", model.file)));
    if (createHash("sha256").update(bytes).digest("hex") !== model.sha256) throw new Error("Unexpected model");
    sessions[key] = await ort.InferenceSession.create(key === "plate" ? await floatPositions(bytes) : bytes, { executionProviders: ["wasm"] });
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      return next(specifier === "./answers" ? "./answers.ts" : specifier, context);
    },
  });
  const { makeCover } = await import("../../src/covering/cover.ts");
  hook.deregister();
  return makeCover(ort, sessions);
}

async function measure(cover, index) {
  const { file, boxes, crop, group } = list[index];
  const source = sharp(join(root, "pictures", basename(file))).autoOrient();
  const { width, height } = (await source.metadata()).autoOrient;
  const { boxes: labels, ...rect } = region(width, height, boxes, crop);
  const angle = index % 4 * 90;
  const input = await source.extract(rect).ensureAlpha().toColourspace("srgb").raw().toBuffer();
  const { data, info } = await sharp(input, { raw: { width: rect.width, height: rect.height, channels: 4 } })
    .rotate(angle).raw().toBuffer({ resolveWithObject: true });
  const view = crop ? "item" : "whole";
  const start = performance.now();
  const { picture, faces, plates } = await cover({ ...info, data });
  const elapsed = performance.now() - start;
  if (elapsed > 5000) return [{ group, view, blocked: true }];
  const jpeg = await sharp(Buffer.from(await picture.arrayBuffer())).rotate(-angle).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const scores = score(jpeg.info.width, jpeg.info.height, labels, jpeg.data);
  return [{ group, view, faces, plates, scores, elapsed }];
}

if (isMainThread) {
  let next = 0;
  const results = [];
  const jobs = timing ? 1 : Number(process.env.COVERING_JOBS ?? 1);
  if (!list.length || !Number.isSafeInteger(jobs) || jobs < 1) throw new Error("Invalid measurement");
  await Promise.all(Array.from({ length: jobs }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2) });
    worker.on("error", reject);
    worker.on("message", row => {
      if (row) results.push(row);
      if (results.length && results.length % 100 === 0) console.log("measured", results.length);
      if (next < list.length) worker.postMessage(next++);
      else worker.terminate().then(resolve, reject);
    });
  })));
  if (timing) {
    if (results.some(([row]) => row.blocked)) throw new Error("Blocked timing sample");
    times(results, jobs);
  } else report(results, true, jobs);
} else {
  const cover = await load();
  parentPort.on("message", async index => parentPort.postMessage(await measure(cover, index)));
  parentPort.postMessage(null);
}
