import { describe, expect, it } from "vitest";
import { openEyes } from "@/vision/eyes";
import { BESIDE, LOOKS, OUTLINES, POINTED, startOutlines, type Followed } from "@/vision/outlines";
import type { Box, Row } from "@/vision/things";
import { boxAt, kindOf, row, type KindName } from "./helpers";

const thing = (id: number, name: KindName, box: Box, now = 0.8): Followed => ({ id, kind: kindOf(name), now, box });
const middle = boxAt(0.5, 0.5, 0.4);
/** The outlines after the same look again and again. */
function after(things: Followed[], looks = LOOKS): number[] {
  const outlines = startOutlines();
  let chosen = new Set<number>();
  for (let i = 0; i < looks; i++) chosen = outlines.choose(things);
  return [...chosen].sort((a, b) => a - b);
}

describe("what gets an outline on the live picture", () => {
  it("is not the desk, the bed or the shelf, but what is on it", () => {
    for (const name of ["Desk", "Bed", "Cabinet/shelf", "Carpet"] as const) {
      expect(after([thing(1, name, boxAt(0.5, 0.5, 0.9), 0.95), thing(2, "Mouse", middle, 0.5)])).toEqual([2]);
    }
  });

  it("is not what the edge of the picture cuts off, unless someone points at it", () => {
    expect(after([thing(1, "Speaker", { x: 0.8, y: 0.2, w: 0.2, h: 0.3 })])).toEqual([]);
    expect(after([thing(1, "Laptop", { x: 0, y: 0.1, w: 0.9, h: 0.9 })])).toEqual([1]);
  });

  it("is one outline for one screen that was seen twice, and none for the seats in a car", () => {
    expect(after([thing(1, "Monitor/TV", { x: 0.1, y: 0.1, w: 0.8, h: 0.7 }, 0.8), thing(2, "Monitor/TV", { x: 0.1, y: 0.1, w: 0.8, h: 0.35 }, 0.7)])).toHaveLength(1);
    expect(after([thing(1, "Car", boxAt(0.5, 0.5, 0.9, 0.5), 0.8), thing(2, "Chair", boxAt(0.4, 0.45, 0.1), 0.9), thing(3, "Chair", boxAt(0.6, 0.45, 0.1), 0.9)])).toEqual([1]);
  });

  it("are both shoes of a pair, also when one is partly behind the other", () => {
    expect(after([thing(1, "Sneakers", { x: 0.02, y: 0.35, w: 0.75, h: 0.6 }), thing(2, "Sneakers", { x: 0.32, y: 0.28, w: 0.66, h: 0.5 })])).toEqual([1, 2]);
  });

  it(`are ${OUTLINES} at most, nearest to the middle first`, () => {
    const row = [0.1, 0.3, 0.5, 0.7, 0.9].map((x, i) => thing(i + 1, "Cup", boxAt(x, 0.5, 0.12)));
    expect(after(row)).toEqual([2, 3, 4]);
  });

  it("needs less where someone points, and more beside it", () => {
    const between = (POINTED.sure + BESIDE.sure) / 2;
    expect(after([thing(1, "Mouse", middle, between), thing(2, "Mouse", boxAt(0.15, 0.15), between)])).toEqual([1]);
    expect(after([thing(1, "Mouse", middle, POINTED.sure - 0.01)])).toEqual([]);
    expect(after([thing(1, "Car", { x: 0, y: 0, w: 1, h: 1 }, between)])).toEqual([]);
  });
});

describe("outlines stay calm", () => {
  it("does not outline what is there for one look, anywhere", () => {
    const outlines = startOutlines();
    for (let i = 1; i < 40; i++) expect(outlines.choose([thing(i, "Cup", boxAt(0.2 + 0.015 * i, 0.5))]).size).toBe(0);
  });

  it("starts after two looks where someone points, and after three beside it", () => {
    const outlines = startOutlines();
    const seen = [thing(1, "Mouse", middle), thing(2, "Cup", boxAt(0.15, 0.15))];
    expect([1, 2, 3].map(() => [...outlines.choose(seen)])).toEqual([[], [1], [1, 2]]);
  });

  it("keeps an outline when the thing is less sure, missing for a look, or carried to the edge", () => {
    const outlines = startOutlines();
    for (let i = 0; i < 3; i++) outlines.choose([thing(1, "Mouse", middle)]);
    for (const next of [thing(1, "Mouse", middle, 0.31), thing(1, "Mouse", middle, 0), thing(1, "Mouse", boxAt(0.2, 0.2), 0.35)]) expect([...outlines.choose([next])]).toEqual([1]);
    expect(outlines.choose([]).size).toBe(0);
  });

  it("does not jump between things that are worth about the same", () => {
    const outlines = startOutlines();
    const at = [0.14, 0.38, 0.62, 0.86];
    const look = (wave: number) => outlines.choose(at.map((x, i) => thing(i + 1, "Cup", boxAt(x, 0.5, 0.15), 0.75 + (i % 2 ? wave : -wave))));
    for (let i = 0; i < 3; i++) look(0);
    const first = [...look(0)].sort();
    for (const wave of [0.05, -0.05, 0.08, -0.08]) expect([...look(wave)].sort()).toEqual(first);
  });
});

describe("the live picture and a photo", () => {
  type Picture = { width: number; height: number };
  const camera: Picture = { width: 720, height: 1280 };
  const desk = [row("Desk", boxAt(0.5, 0.5, 0.98), 0.9), row("Mouse", boxAt(0.5, 0.5, 0.3), 0.8), row("Speaker", { x: 0.85, y: 0.1, w: 0.15, h: 0.2 }, 0.8)];
  const eyesOn = (rows: Row[]) => openEyes<Picture>({ find: async () => rows, print: async () => [1], cut: async (picture) => picture });

  it("outlines the mouse alone, with the number that a tap on it has", async () => {
    const eyes = eyesOn(desk);
    expect(await eyes.watch(camera)).toEqual([]);
    const [mouse, ...others] = await eyes.watch(camera);
    expect(others).toEqual([]);
    expect(mouse!.box.w).toBeCloseTo(0.3);
    expect(await eyes.tap(camera, { x: 0.5, y: 0.5 })).toMatchObject({ thing: { id: mouse!.id } });
  });

  it("still finds what has no outline when it is tapped (S2.3)", async () => {
    const eyes = eyesOn(desk);
    for (let i = 0; i < 4; i++) await eyes.watch(camera);
    expect(await eyes.tap(camera, { x: 0.93, y: 0.2 })).toMatchObject({ thing: { box: { x: 0.85 } } });
  });

  it("outlines a photo at once, after its only look", async () => {
    expect(await eyesOn(desk).choose(camera)).toHaveLength(1);
  });
});
