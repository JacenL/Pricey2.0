import { describe, expect, it } from "vitest";
import { region, score, type Label } from "./scoring";
import { expand } from "./views";

describe("covering measurement", () => {
  const crop = { x: 0.25, y: 0, w: 0.5, h: 0.5 };

  it("keeps face scenes, both plate views and only the requested clean crops", () => {
    const rows = ["face", "plate", "clean", "clean"].map((group, id) => ({ id: String(id), group, crop, file: "example", boxes: [] }));
    const result = expand(rows, new Set(["3"]));
    expect(result.map(row => [row.group, row.crop])).toEqual([
      ["face", undefined], ["plate", undefined], ["plate", crop], ["clean", crop],
    ]);
    expect(expand([{ id: "1", file: "example", group: "plate", boxes: [] }])).toHaveLength(1);
  });

  it("rounds crop edges once, clips labels and drops only those completely outside", () => {
    const boxes: Label[] = [
      { what: "plate", x: 0.125, y: 0.25, w: 0.25, h: 0.5 },
      { what: "plate", x: 0.75, y: 0.25, w: 0.125, h: 0.125 },
    ];
    expect(region(800, 400, boxes, crop)).toEqual({
      left: 200, top: 0, width: 400, height: 200,
      boxes: [{ what: "plate", x: 0, y: 0.5, w: 0.25, h: 0.5 }],
    });
    expect(region(803, 401, [], crop)).toMatchObject({ left: 201, width: 401, height: 201 });
    expect(() => region(800, 400, [], { ...crop, w: 0 })).toThrow();
  });

  it("uses visible width at sending size and the fraction actually painted", () => {
    const pixels = new Uint8Array(100 * 10 * 4);
    for (let i = 0; i < 900; i++) pixels.set([104, 32, 192, 255], i * 4);
    const labels = ([["face", 0.2], ["face", 0.19], ["plate", 0.3], ["plate", 0.29]] as const)
      .map(([what, w]) => ({ x: 0, y: 0, w, h: 1, what }));
    const result = score(100, 10, labels, pixels);
    expect(result.map(r => r.small)).toEqual([false, true, false, true]);
    expect(result.every(r => r.share === 0.9)).toBe(true);
    expect(() => score(1001, 1, [], new Uint8Array(4004))).toThrow();
  });
});
