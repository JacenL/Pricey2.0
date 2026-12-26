import type * as Ort from "onnxruntime-web";
import { candidates, confirmation, confirmed, isSure, faces, fromZoom, grow, join, plates, undoTurn, type Box, type Candidate } from "./answers";
import type { Result } from "./worker";

function canvas(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error("Canvas unavailable");
  return ctx;
}

type Sessions = Record<"yunet" | "plate" | "scrfd", Ort.InferenceSession>;

export async function makeCover(ort: typeof Ort, sessions: Sessions) {
  async function run(ctx: OffscreenCanvasRenderingContext2D, kind: keyof Sessions) {
    const size = ctx.canvas.width;
    const rgba = ctx.getImageData(0, 0, size, size).data;
    // Some browsers lack isContextLost. A valid opaque readback always has alpha.
    if (ctx.isContextLost?.() || rgba[3] !== 255) throw new Error("Lost input");
    const area = size * size;
    const input = new Float32Array(area * 3);
    for (let i = 0; i < area; i++) {
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      if (kind === "scrfd") {
        input[i] = (r - 127.5) / 128;
        input[area + i] = (g - 127.5) / 128;
        input[area * 2 + i] = (b - 127.5) / 128;
      } else if (kind === "plate") {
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
    return session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", input, [1, 3, size, size]) });
  }

  async function detect(source: OffscreenCanvas, kind: "plate" | "yunet", turn: number, size = 640) {
    const ctx = canvas(size, size);
    const scale = size / Math.max(source.width, source.height);
    const w = kind === "plate" ? size : Math.max(1, Math.round(source.width * scale));
    const h = kind === "plate" ? size : Math.max(1, Math.round(source.height * scale));
    const width = turn % 2 ? h : w, height = turn % 2 ? w : h;
    ctx.translate(turn === 1 || turn === 2 ? width : 0, turn >= 2 ? height : 0);
    ctx.rotate(turn * Math.PI / 2);
    ctx.drawImage(source, 0, 0, w, h);
    return { ctx, output: await run(ctx, kind), width, height };
  }

  async function detectPlates(source: OffscreenCanvas, turn: number, zoom = false): Promise<Box[]> {
    const size = 640;
    const { ctx, output } = await detect(source, "plate", turn, size);
    const result = plates(output, zoom);
    const found = result.found.map(hit => undoTurn(hit, turn));
    if (!zoom && result.zoom) {
      const { x, y } = result.zoom;
      const close = canvas(size, size);
      close.drawImage(ctx.canvas, x * size, y * size, size / 2, size / 2, 0, 0, size, size);
      if (close.isContextLost?.()) throw new Error("Lost close-up");
      for (const b of await detectPlates(close.canvas, 0, true)) {
        found.push(undoTurn(fromZoom(b, result.zoom), turn));
      }
    }
    return found;
  }

  async function closeUp(source: OffscreenCanvas, box: Box, room: number) {
    const { width, height } = source;
    const side = Math.max(1, Math.round(room * Math.max((box.right - box.left) * width, (box.bottom - box.top) * height)));
    const left = Math.round(((box.left + box.right) * width - side) / 2);
    const top = Math.round(((box.top + box.bottom) * height - side) / 2);
    const grid = canvas(640, 640);
    for (let turn = 0; turn < 4; turn++) {
      const x = (turn % 2) * 320, y = Math.floor(turn / 2) * 320;
      grid.setTransform(1, 0, 0, 1, x + 160, y + 160);
      grid.rotate(turn * Math.PI / 2);
      // drawImage clips the source at its edges and leaves the rest black.
      grid.drawImage(source, left, top, side, side, -160, -160, 320, 320);
    }
    return confirmation(await run(grid, "scrfd"));
  }

  async function detectFaces(source: OffscreenCanvas, turn: number, size: number) {
    const { output, width, height } = await detect(source, "yunet", turn, size);
    return faces(output, size, width, height).map(hit => ({ ...undoTurn(hit, turn), turn, score: hit.score }));
  }

  const sample = canvas(128, 128);
  sample.fillStyle = "white";
  sample.fillRect(32, 32, 64, 64);
  await detectFaces(sample.canvas, 0, 640);
  await detectFaces(sample.canvas, 0, 320);
  await closeUp(sample.canvas, { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 }, 1.6);
  await detectPlates(sample.canvas, 0);

  return async (crop: ImageBitmap): Promise<Result> => {
    if (!crop.width || !crop.height) throw new Error("Empty crop");
    const scale = Math.min(1, 1000 / Math.max(crop.width, crop.height));
    const width = Math.max(1, Math.round(scale * crop.width));
    const height = Math.max(1, Math.round(scale * crop.height));
    const ctx = canvas(width, height);
    ctx.drawImage(crop, 0, 0, width, height);
    const hits: Candidate[] = [], people: Box[] = [], tags: Box[] = [];
    for (let turn = 0; turn < 4; turn++) {
      hits.push(...await detectFaces(ctx.canvas, turn, 640));
      hits.push(...await detectFaces(ctx.canvas, turn, 320));
      tags.push(...await detectPlates(ctx.canvas, turn));
    }
    for (const [index, group] of candidates(hits).entries()) {
      // Bound extra work in crowds. Cover every remaining proposal.
      if (index >= 8 || isSure(group) || confirmed(group, await closeUp(ctx.canvas, group[0]!, 1.6), await closeUp(ctx.canvas, group[0]!, 2.5))) {
        people.push(...group);
      }
    }
    function paint(boxes: Box[], pad: number) {
      const merged = join(boxes);
      ctx.fillStyle = "#6820c0";
      for (const box of merged) {
        const { left, top, right, bottom } = grow(box, pad, width, height);
        ctx.fillRect(left, top, right - left, bottom - top);
        const pixel = ctx.getImageData(left, top, 1, 1).data;
        if (pixel[0] !== 104 || pixel[1] !== 32 || pixel[2] !== 192 || pixel[3] !== 255) {
          throw new Error("Cover was not drawn");
        }
      }
      return merged.length;
    }
    const counts = { faces: paint(people, 0.45), plates: paint(tags, 0.35) };
    if (ctx.isContextLost?.()) throw new Error("Lost picture");
    const picture = await ctx.canvas.convertToBlob({ type: "image/jpeg", quality: 0.93 });
    if (ctx.isContextLost?.()) throw new Error("Lost picture");
    return { picture, ...counts };
  };
}
