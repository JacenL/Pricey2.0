import type { Turn } from "./upright";

type Crop = { x: number; y: number; w: number; h: number };

/** Puts part of a picture on a canvas that is used again and again. White first, so nothing of the picture before shows through a transparent one. `turn` is in quarter turns to the left. */
export function paint(context: OffscreenCanvasRenderingContext2D, frame: ImageBitmap, { x, y, w, h }: Crop, width: number, height = width, turn: Turn = 0) {
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  if (turn === 0) return context.drawImage(frame, x, y, w, h, 0, 0, width, height);
  // Where the left top corner of the picture goes, and which way its width and height run from there.
  if (turn === 1) context.setTransform(0, -1, 1, 0, 0, height);
  else context.setTransform(0, 1, -1, 0, width, 0);
  context.drawImage(frame, x, y, w, h, 0, 0, height, width);
  context.setTransform(1, 0, 0, 1, 0, 0);
}
