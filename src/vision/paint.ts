type Crop = { x: number; y: number; w: number; h: number };

/** Puts part of a picture on a canvas that is used again and again. White first, so nothing of the picture before shows through a transparent one. */
export function paint(context: OffscreenCanvasRenderingContext2D, frame: ImageBitmap, { x, y, w, h }: Crop, size: number) {
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);
  context.drawImage(frame, x, y, w, h, 0, 0, size, size);
}
