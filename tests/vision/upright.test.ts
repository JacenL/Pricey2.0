import { describe, expect, it } from "vitest";
import { openEyes } from "@/vision/eyes";
import type { Box, Row } from "@/vision/things";
import { AGAIN, ASK, BY, startUpright, turnedBack, WINS, type Turn } from "@/vision/upright";
import { boxAt, row } from "./helpers";

type Picture = { width: number; height: number };
const camera: Picture = { width: 720, height: 1280 };

/** The box as the model sees it, when it gets the picture turned. */
const turned = (box: Box, turn: Turn): Box => (turn === 0 ? box : turn === 1 ? { x: box.y, y: 1 - box.x - box.w, w: box.h, h: box.w } : { x: 1 - box.y - box.h, y: box.x, w: box.h, h: box.w });
const place: Box = { x: 0.2, y: 0.35, w: 0.4, h: 0.2 };

/** A room where the model is sure of the headphones only when they stand upright. */
function room(upright: Turn) {
  const state = { upright, asked: [] as Turn[], prints: [] as Turn[], cuts: [] as Turn[] };
  const find = async (_: Picture, part: Box, turn: Turn) => {
    state.asked.push(turn);
    // A closer look sees a part of the picture. Only whole looks matter here.
    if (part.w < 1 || part.h < 1) return [];
    return [turn === state.upright ? row("Head Phone", turned(place, turn), 0.8) : row("Car", turned(place, turn), 0.45)];
  };
  const eyes = openEyes<Picture>({ find, print: async (_, __, turn) => (state.prints.push(turn), [1]), cut: async (picture, _, turn) => (state.cuts.push(turn), picture) });
  return { state, eyes };
}
/** So many looks until the direction has changed, at most. */
const PATIENCE = ASK * (WINS + 2) + AGAIN * WINS;

describe("a phone that is held sideways while its rotation lock is on", () => {
  it("gives places in the picture itself, whichever way the model saw it", () => {
    for (const turn of [0, 1, 3] as const) {
      const [back] = turnedBack([row("Mouse", turned(place, turn), 0.8)], turn);
      const [, x, y, w, h] = back!.box;
      expect([x - w / 2, y - h / 2, w, h].map((value) => Number(value.toFixed(6)))).toEqual([0.2, 0.35, 0.4, 0.2]);
    }
  });

  it.each([1, 3] as const)("is found out from the pictures, and a tap then uses the upright one (%i)", async (side) => {
    const { eyes, state } = room(side);
    for (let i = 0; i < PATIENCE; i++) await eyes.watch(camera);
    const [thing] = await eyes.watch(camera);
    expect(thing).toMatchObject({ category: "headphones" });
    expect(thing!.box.x).toBeCloseTo(place.x);
    expect(thing!.box.w).toBeCloseTo(place.w);
    expect(await eyes.tap(camera, { x: 0.4, y: 0.45 })).toMatchObject({ result: "item", thing: { id: thing!.id, category: "headphones" } });
    expect([state.prints, state.cuts]).toEqual([[side], [side]]);
  });

  it("comes back when the phone is held upright again", async () => {
    const { eyes, state } = room(1);
    for (let i = 0; i < PATIENCE; i++) await eyes.watch(camera);
    state.upright = 0;
    for (let i = 0; i < PATIENCE; i++) await eyes.watch(camera);
    state.asked = [];
    await eyes.tap(camera, { x: 0.4, y: 0.45 });
    expect(state.asked[0]).toBe(0);
  });

  it("starts upright for a chosen photo, after it, and when the page itself turns", async () => {
    for (const next of ["choose", "after", "page"] as const) {
      const { eyes, state } = room(1);
      for (let i = 0; i < PATIENCE; i++) await eyes.watch(camera);
      if (next === "after") await eyes.choose({ width: 720, height: 1280 });
      state.asked = [];
      if (next === "choose") await eyes.choose(camera);
      else await eyes.watch(next === "page" ? { width: 1280, height: 720 } : camera);
      expect(state.asked[0]).toBe(0);
    }
  });
});

describe("an upright phone", () => {
  const rows = (sure: number): Row[] => [row("Mouse", boxAt(0.5, 0.5), sure)];

  it("stays upright when another direction is as good, or wins only now and then", async () => {
    const same = startUpright();
    for (let i = 0; i < 200; i++) await same.check(rows(0.6), async () => rows(0.6 * BY - 0.01));
    expect(same.turn()).toBe(0);
    const lucky = startUpright();
    let asked = 0;
    for (let i = 0; i < 400; i++) await lucky.check(rows(0.5), async () => rows(++asked % WINS ? 0.9 : 0.4));
    expect(lucky.turn()).toBe(0);
  });

  it(`costs one more look in ${ASK}, and none for a photo or a tap`, async () => {
    const { eyes, state } = room(0);
    for (let i = 0; i < ASK * 10; i++) await eyes.watch(camera);
    expect(state.asked).toHaveLength(ASK * 10 + 10);
    expect(new Set(state.asked)).toEqual(new Set([0, 1, 3]));
    state.asked = [];
    await eyes.choose(camera);
    expect(state.asked).toEqual([0]);
  });
});
