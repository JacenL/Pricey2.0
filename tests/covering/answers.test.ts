import { describe, expect, it } from "vitest";
import { faces, fromZoom, grow, join, plates, undoTurn } from "../../src/covering/answers";
import { floatPositions } from "../../src/covering/positions";

function tensor(rows: number, width: number, fill = 0) {
  return { dims: [1, rows, width], data: new Float32Array(rows * width).fill(fill) };
}

function faceOutput() {
  const out: Record<string, ReturnType<typeof tensor>> = {};
  for (const step of [8, 16, 32]) {
    const rows = (320 / step) ** 2;
    out["cls_" + step] = tensor(rows, 1, 0.9);
    out["obj_" + step] = tensor(rows, 1, 0.01);
    out["bbox_" + step] = tensor(rows, 4);
    out["kps_" + step] = tensor(rows, 10);
  }
  return out;
}

const plateOutput = () => ({ scores: tensor(300, 1, 0.01), boxes: tensor(300, 4, 0.1) });

describe("reading full model answers", () => {
  it("distinguishes a complete negative from missing, zeroed or malformed output", () => {
    expect(plates(plateOutput()).found).toEqual([]);
    expect(faces(faceOutput(), 320, 320, 160)).toEqual([]);
    expect(() => plates({})).toThrow();
    expect(() => plates({ scores: tensor(300, 1, 0.1), boxes: tensor(300, 4) })).toThrow();
    expect(() => plates({ ...plateOutput(), scores: tensor(300, 1) })).toThrow();
    expect(() => plates({ ...plateOutput(), scores: tensor(0, 1) })).toThrow();
    expect(() => plates({ ...plateOutput(), boxes: tensor(4, 300) })).toThrow();
    expect(() => faces({}, 320, 320, 160)).toThrow();
    const out = faceOutput();
    delete out.kps_32;
    expect(() => faces(out, 320, 320, 160)).toThrow();
  });

  it("rejects a corrupt value even in the last low-confidence row", () => {
    for (const bad of [NaN, Infinity, -Infinity, -1, 1.01]) {
      const output = plateOutput();
      output.scores.data[299] = bad;
      expect(() => plates(output)).toThrow();
    }
    const output = plateOutput();
    output.boxes.data[1199] = NaN;
    expect(() => plates(output)).toThrow();
    const out = faceOutput();
    out.kps_32!.data[999] = Infinity;
    expect(() => faces(out, 320, 320, 160)).toThrow();
  });

  it("decodes YuNet grid offsets, log sizes and top-left padding", () => {
    const out = faceOutput();
    const row = 2 * 10 + 3;
    out.obj_32!.data[row] = 0.5;
    out.bbox_32!.data.set([0.5, 0, Math.log(2), 0], 4 * row);
    const [box] = faces(out, 320, 320, 160);
    expect(box!.left).toBeCloseTo(0.25);
    expect(box!.right).toBeCloseTo(0.45);
    expect(box!.top).toBeCloseTo(0.3);
    expect(box!.bottom).toBeCloseTo(0.5);
    out.bbox_32!.data[4 * row + 2] = 100;
    expect(() => faces(out, 320, 320, 160)).toThrow();
  });

  it("reads plate centres and sizes, refusing impossible detections", () => {
    const out = plateOutput();
    out.scores.data[0] = 0.95;
    out.boxes.data.set([0.5, 0.25, 0.5, 0.125]);
    expect(plates(out).found).toEqual([{ left: 0.25, top: 0.1875, right: 0.75, bottom: 0.3125 }]);
    for (const w of [0, -0.1, 100]) {
      out.boxes.data[2] = w;
      expect(() => plates(out)).toThrow();
    }
  });

  it("keeps the strongest small candidate's close-up in bounds", () => {
    const out = plateOutput();
    out.scores.data.set([0.22, 0.3, 0.15]);
    out.boxes.data.set([0.98, 0.05, 0.07, 0.03], 4);
    expect(plates(out).zoom).toEqual({ x: 0.5, y: 0 });
    expect(fromZoom({ left: 0.25, top: 0, right: 1, bottom: 0.5 }, plates(out).zoom!))
      .toEqual({ left: 0.625, top: 0, right: 1, bottom: 0.25 });
  });

  it("never converts another file as though it were the pinned plate model", async () => {
    await expect(floatPositions(new Uint8Array(0))).rejects.toThrow();
    await expect(floatPositions(new Uint8Array(7104569))).rejects.toThrow();
  });
});

describe("covering geometry", () => {
  const a = { left: 0, top: 0.25, right: 0.5, bottom: 1 };
  it("undoes all four turns without swapping the long and short sides", () => {
    expect(undoTurn(a, 0)).toEqual(a);
    expect(undoTurn(a, 1)).toEqual({ left: 0.25, top: 0.5, right: 1, bottom: 1 });
    expect(undoTurn(a, 2)).toEqual({ left: 0.5, top: 0, right: 1, bottom: 0.75 });
    expect(undoTurn(a, 3)).toEqual({ left: 0, top: 0, right: 0.75, bottom: 0.5 });
  });

  it("joins duplicates without losing edges or swallowing a separate object", () => {
    const other = { left: 0.8, top: 0.1, right: 1, bottom: 0.2 };
    expect(join([a, other, { ...a, left: 0.1, right: 0.6 }])).toEqual([other, { ...a, right: 0.6 }]);
    expect(join([])).toEqual([]);
    expect(() => join([{ ...a, left: NaN }])).toThrow();
    expect(() => join([{ ...a, left: 0.6 }])).toThrow();
  });

  it("rounds outwards, clipping at the image boundary", () => {
    expect(grow(a, 0.2, 99, 50)).toEqual({ left: 0, top: 4, right: 60, bottom: 50 });
  });
});
