export type Rect = { x: number; y: number; w: number; h: number };
export type Label = Rect & { what: "face" | "plate" };

// Runs in both Node and the browser. Clip the visible part before measuring
// label width at JPEG size. Count partially visible labels too.
export function region(width: number, height: number, boxes: Label[], crop?: Rect) {
  if (!crop) return { left: 0, top: 0, width, height, boxes };
  const { x, y, w, h } = crop;
  if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || x + w > 1.000001 || y + h > 1.000001) throw new Error("Invalid crop");
  const left = Math.round(x * width), top = Math.round(y * height);
  const right = Math.round((x + w) * width), bottom = Math.round((y + h) * height);
  const W = right - left, H = bottom - top;
  if (W <= 0 || H <= 0) throw new Error("Empty crop");
  const visible = boxes.flatMap(({ x, y, w, h, what }) => {
    const l = Math.max(x * width, left), t = Math.max(y * height, top);
    const r = Math.min((x + w) * width, right), b = Math.min((y + h) * height, bottom);
    if (l >= r || t >= b) return [];
    return [{ what, x: (l - left) / W, y: (t - top) / H, w: (r - l) / W, h: (b - t) / H }];
  });
  return { left, top, width: W, height: H, boxes: visible };
}

// Inspect pixels decoded from the returned JPEG in the original orientation.
// JPEG compression can slightly change the flat paint colour at the edges.
export function score(width: number, height: number, boxes: Label[], pixels: Uint8Array | Uint8ClampedArray) {
  if (Math.max(width, height) > 1000 || pixels.length !== 4 * width * height) throw new Error("Invalid output");
  return boxes.map(({ x, y, w, h, what }) => {
    const left = Math.floor(x * width), top = Math.floor(y * height);
    const right = Math.min(width, Math.ceil((x + w) * width)), bottom = Math.min(height, Math.ceil((y + h) * height));
    if (right <= left || bottom <= top) throw new Error("Empty label");
    let covered = 0;
    for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) {
      const at = 4 * (j * width + i);
      if (Math.abs(pixels[at]! - 104) <= 12 && Math.abs(pixels[at + 1]! - 32) <= 12 && Math.abs(pixels[at + 2]! - 192) <= 12) covered++;
    }
    return { what, small: w * width < (what === "face" ? 20 : 30), share: covered / ((right - left) * (bottom - top)) };
  });
}
