import { describe, expect, it } from "vitest";
import { candidates, confirmation, confirmed, faces, fromZoom, grow, join, plates, undoTurn } from "../../src/covering/answers";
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

  it("leaves out a weak face in the black padding, and stops at a sure one", () => {
    const out = faceOutput();
    out.obj_32!.data[7 * 10 + 3] = 0.05; // below a picture that is 160 of 320 pixels high
    expect(faces(out, 320, 320, 160)).toEqual([]);
    expect(faces(out, 320, 320, 320)).toHaveLength(1);
    out.obj_32!.data[7 * 10 + 3] = 0.5;
    expect(() => faces(out, 320, 320, 160)).toThrow("Invalid covering result");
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

  it("covers a plate from a score of 0.25 on", () => {
    for (const [score, found] of [[0.26, 1], [0.24, 0]] as const) {
      const out = plateOutput();
      out.scores.data.set([score, 0.01, 0.01]);
      out.boxes.data.set([0.5, 0.5, 0.2, 0.1], 0);
      expect(plates(out).found).toHaveLength(found);
    }
  });

  it("leaves out a weak guess with an impossible box, and stops at a sure one", () => {
    for (const box of [[0.5, 0.5, -0.02, 0.1], [0.5, 0.5, 0.1, 0], [1.4, 0.5, 0.1, 0.1], [0.5, 0.5, 3, 0.1]]) {
      const out = plateOutput();
      out.boxes.data.set(box, 0);
      out.scores.data.set([0.3, 0.01, 0.01]);
      expect(plates(out).found).toEqual([]);
      out.scores.data.set([0.4, 0.01, 0.01]);
      expect(() => plates(out)).toThrow("Invalid covering result");
    }
  });

  it("keeps the strongest small candidate's close-up in bounds", () => {
    const out = plateOutput();
    out.scores.data.set([0.22, 0.24, 0.15]); // all below the limit of 0.25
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

describe("round two confirmation", () => {
  it("reads both anchors in each quadrant, ignoring the seams", () => {
    const out: Record<string, ReturnType<typeof tensor>> = {};
    for (const stride of [8, 16, 32]) {
      const rows = 2 * (640 / stride) ** 2;
      out["score_" + stride] = tensor(rows, 1, 0.01);
      out["bbox_" + stride] = tensor(rows, 4, 1);
    }
    const scores = out.score_32!.data;
    scores[0] = 1;
    scores[2 * (5 * 20 + 5)] = 0.125;
    scores[2 * (5 * 20 + 15) + 1] = 0.25;
    scores[2 * (15 * 20 + 5)] = 0.5;
    scores[2 * (15 * 20 + 15) + 1] = 0.75;
    expect(confirmation(out)).toEqual([0.125, 0.25, 0.5, 0.75]);
    scores[799] = NaN;
    expect(() => confirmation(out)).toThrow();
    scores[799] = 0;
    out.bbox_16!.data.fill(0);
    expect(() => confirmation(out)).toThrow();
    out.bbox_16!.data.fill(1);
    out.score_8!.data.fill(0);
    expect(() => confirmation(out)).toThrow();
  });

  it("keeps separate close-ups for neighbouring faces and groups duplicates around the strongest", () => {
    const a = { left: 0, top: 0, right: 0.25, bottom: 0.25, turn: 0, score: 0.9 };
    const duplicate = { ...a, left: 0.05, turn: 1, score: 0.4 };
    const b = { ...a, left: 0.2, right: 0.4, score: 0.8 };
    expect(candidates([duplicate, b, a])).toEqual([[a, duplicate], [b]]);
    expect(confirmed([a], [0.6, 0.2, 0.1, 0.2], [0.2, 0.2, 0.2, 0.2])).toBe(true);
  });

  it("always covers a face the first detector is fairly sure of, whatever the close-ups say", () => {
    const find = (score: number) => ({ left: 0, top: 0, right: 0.2, bottom: 0.2, turn: 0, score });
    const nothing = [0, 0, 0, 0];
    // Scores of real faces that the close-ups had thrown out.
    for (const score of [0.66, 0.77, 0.8, 0.81]) expect(confirmed([find(score)], nothing, nothing)).toBe(true);
    expect(confirmed([find(0.4), find(0.6)], nothing, nothing)).toBe(true);
    expect(confirmed([find(0.59)], nothing, nothing)).toBe(false);
  });

  it("keeps strong plate close-ups even when they occupy most of the frame", () => {
    const out = plateOutput();
    out.boxes.data.set([0.5, 0.5, 0.8, 0.5]);
    out.scores.data[0] = 0.5;
    expect(plates(out).found).toHaveLength(0);
    expect(plates(out, true).found).toHaveLength(1);
    out.scores.data[0] = 0.8;
    expect(plates(out).found).toHaveLength(1);
  });
});
