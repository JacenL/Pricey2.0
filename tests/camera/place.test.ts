import { describe, expect, it } from "vitest";
import { aim, drawn, glide, inPicture, inView, lay, lift, onScreen } from "@/camera/place";
import type { Thing } from "@/vision";

const phone = { width: 402, height: 874 };
const thing = (id: number, x: number, y: number, w: number, h: number): Thing => ({ id, category: "phone", box: { x, y, w, h } });
const whole = { x: 0, y: 0, w: 400, h: 800 };

describe("where the picture lies", () => {
  it("fills the screen with the camera, and shows a photo whole", () => {
    const camera = lay({ width: 720, height: 1280 }, phone, "cover");
    expect([camera.h, camera.y]).toEqual([874, 0]);
    expect(camera.w).toBeGreaterThan(402);
    expect(camera.x).toBeCloseTo((402 - camera.w) / 2);
    const photo = lay({ width: 1600, height: 1200 }, phone, "contain");
    expect([photo.w, photo.x]).toEqual([expect.closeTo(402), expect.closeTo(0)]);
    expect(photo.y).toBeCloseTo((874 - 301.5) / 2);
  });

  it("shows no box without a size, inside or outside the screen", () => {
    expect(inView([thing(1, 0.5, 0.5, 0, 0), thing(2, -0.5, -0.5, 0, 0), thing(3, 0.5, 0.5, 0.1, 0.1)], whole, phone).map(({ id }) => id)).toEqual([3]);
  });

  it("does not break before there is a picture", () => {
    expect(lay({ width: 0, height: 0 }, phone, "cover")).toEqual({ x: 0, y: 0, w: 402, h: 874 });
  });

  it("goes from shares to pixels and back", () => {
    const picture = lay({ width: 720, height: 1280 }, phone, "cover");
    const box = onScreen({ x: 0.3, y: 0.4, w: 0.1, h: 0.1 }, picture);
    const back = inPicture(box, picture);
    expect([back.x, back.y]).toEqual([expect.closeTo(0.3), expect.closeTo(0.4)]);
  });

  it("leaves out things that are beside the screen", () => {
    const picture = { x: -200, y: 0, w: 800, h: 800 }; // the screen shows shares 0.25 to 0.75
    const things = [thing(1, 0, 0, 0.2, 0.2), thing(2, 0.4, 0.4, 0.2, 0.2), thing(3, 0.1, 0, 0.3, 0.2), thing(4, 0.1, 0, 0.18, 0.2)];
    expect(inView(things, picture, { width: 400, height: 800 }).map(({ id }) => id)).toEqual([2, 3]);
  });
});

describe("what a finger means", () => {
  const small = thing(1, 0.5, 0.5, 0.02, 0.01); // 8 x 8 pixels at 200, 400
  const big = thing(2, 0.1, 0.1, 0.8, 0.8);

  it("takes the smallest box under it, at the place of the finger", () => {
    expect(aim([big, small], { x: 204, y: 404 }, whole)).toEqual({ at: { x: 0.51, y: 0.505 }, thing: small });
    expect(aim([big, small], { x: 100, y: 200 }, whole)?.thing).toBe(big);
  });

  it("helps with things smaller than a finger, and not beside large ones", () => {
    const helped = aim([small], { x: 190, y: 390 }, whole);
    expect(helped?.thing).toBe(small);
    expect(helped?.at).toEqual({ x: expect.closeTo(0.51), y: expect.closeTo(0.505) });
    expect(aim([small], { x: 170, y: 390 }, whole)?.thing).toBeNull();
    expect(aim([thing(3, 0.5, 0.5, 0.3, 0.3)], { x: 195, y: 420 }, whole)?.thing).toBeNull();
  });

  it("means nothing outside the picture", () => {
    expect(aim([big], { x: 200, y: 5 }, { x: 0, y: 100, w: 400, h: 300 })).toBeNull();
  });
});

describe("the outline", () => {
  const box = { x: 40, y: 60, w: 200, h: 120 };
  const numbers = (path: string) => path.match(/-?\d+(\.\d+)?/g)!.map(Number);

  it("is always the same for the same thing, and another one for another thing", () => {
    expect(drawn(box, 4)).toBe(drawn(box, 4));
    expect(drawn(box, 4)).not.toBe(drawn(box, 5));
  });

  it("does not jump when the box moves a little", () => {
    const [a, b] = [numbers(drawn(box, 4)), numbers(drawn({ ...box, x: 41, w: 201 }, 4))];
    expect(a).toHaveLength(b.length);
    expect(Math.max(...a.map((value, i) => Math.abs(value - b[i]!)))).toBeLessThan(2.5);
  });

  it.each([1, 2, 3, 400, -9])("stays close to the box and is not a perfect one (thing %i)", (id) => {
    const all = numbers(drawn(box, id));
    const [xs, ys] = [all.filter((_, i) => i % 2 === 0), all.filter((_, i) => i % 2 === 1)];
    expect(Math.min(...xs)).toBeGreaterThan(40 - 17);
    expect(Math.max(...xs)).toBeLessThan(240 + 17);
    expect(Math.min(...ys)).toBeGreaterThan(60 - 17);
    expect(Math.max(...ys)).toBeLessThan(180 + 17);
    expect(new Set(xs).size).toBeGreaterThan(8);
  });

  it("can be drawn for a box without a size", () => {
    expect(drawn({ x: 5, y: 5, w: 0, h: 0 }, 1)).not.toMatch(/NaN|Infinity/);
  });

  it("glides to the new box, most of the way in a tenth of a second, and arrives", () => {
    const to = { x: 1, y: 0, w: 1, h: 1 };
    const from = { x: 0, y: 0, w: 1, h: 1 };
    expect(glide(from, to, 16).x).toBeGreaterThan(0.2);
    expect(glide(from, to, 16).x).toBeLessThan(0.5);
    expect(glide(from, to, 100).x).toBeGreaterThan(0.8);
    expect(glide(from, to, Infinity)).toEqual(to); // calmer motion: no gliding
    expect(glide({ ...to, x: 0.99999 }, to, 1)).toEqual(to);
  });
});

describe("making room for the paper", () => {
  it("moves the picture up only when the thing is behind the paper", () => {
    expect(lift({ x: 0, y: 100, w: 50, h: 100 }, 874, 300)).toBe(0);
    expect(lift({ x: 0, y: 600, w: 50, h: 100 }, 874, 300)).toBe(146);
  });
  it("never shows more than the paper covers, and keeps the top of the thing in view", () => {
    expect(lift({ x: 0, y: 860, w: 50, h: 500 }, 874, 300)).toBe(300);
    expect(lift({ x: 0, y: 60, w: 50, h: 800 }, 874, 300)).toBe(40);
  });
});
