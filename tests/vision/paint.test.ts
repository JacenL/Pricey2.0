import { expect, it } from "vitest";
import { paint } from "@/vision/paint";

/** One pixel of a canvas that puts new colours over old ones, as a real one does. */
function onePixel() {
  let colour = [0, 0, 0, 0];
  const over = ([r, g, b, a]: number[]) => { colour = [r!, g!, b!].map((value, i) => value * a! + colour[i]! * (1 - a!)).concat(a! + colour[3]! * (1 - a!)); };
  return {
    colour: () => colour,
    context: { fillStyle: "" as string | CanvasGradient | CanvasPattern, fillRect() { over(this.fillStyle === "#fff" ? [255, 255, 255, 1] : [0, 0, 0, 1]); }, drawImage(frame: unknown) { over(frame as number[]); } },
  };
}
const crop = { x: 0, y: 0, w: 1, h: 1 };
const draw = (pixel: ReturnType<typeof onePixel>, frame: number[]) => paint(pixel.context as unknown as OffscreenCanvasRenderingContext2D, frame as unknown as ImageBitmap, crop, 1);

it("never leaves anything of the picture before under a transparent one", () => {
  const used = onePixel();
  draw(used, [255, 0, 0, 1]);
  draw(used, [0, 0, 0, 0]);
  expect(used.colour()).toEqual([255, 255, 255, 1]);
  const fresh = onePixel();
  draw(fresh, [0, 0, 255, 0.5]);
  draw(used, [0, 0, 255, 0.5]);
  expect(used.colour()).toEqual(fresh.colour());
});

it("shows an opaque picture as it is", () => {
  const pixel = onePixel();
  draw(pixel, [10, 20, 30, 1]);
  expect(pixel.colour()).toEqual([10, 20, 30, 1]);
});

/** Where a place in the picture, in shares, ends up on the canvas. */
function placeAfter(turn: 0 | 1 | 3, x: number, y: number) {
  let [a, b, c, d, e, f] = [1, 0, 0, 1, 0, 0];
  let place: number[] = [];
  const context = {
    fillStyle: "", fillRect() {},
    setTransform(...to: [number, number, number, number, number, number]) { [a, b, c, d, e, f] = to; },
    drawImage(_: unknown, _x: number, _y: number, _w: number, _h: number, left: number, top: number, w: number, h: number) {
      const [px, py] = [left + x * w, top + y * h];
      place = [a * px + c * py + e, b * px + d * py + f];
    },
  };
  paint(context as unknown as OffscreenCanvasRenderingContext2D, {} as ImageBitmap, crop, 300, 200, turn);
  expect([a, b, c, d, e, f]).toEqual([1, 0, 0, 1, 0, 0]);
  return place;
}

it("turns a picture to the left or to the right, and leaves the canvas as it was", () => {
  expect(placeAfter(0, 1, 0)).toEqual([300, 0]);
  // To the left, the right top corner becomes the left top one. To the right, the left bottom one does.
  expect([placeAfter(1, 1, 0), placeAfter(1, 0, 0), placeAfter(1, 1, 1)]).toEqual([[0, 0], [0, 200], [300, 0]]);
  expect([placeAfter(3, 0, 1), placeAfter(3, 0, 0), placeAfter(3, 1, 1)]).toEqual([[0, 0], [300, 0], [0, 200]]);
});
