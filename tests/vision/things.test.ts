import { describe, expect, it } from "vitest";
import { around, believed, clip, decide, inPixels, overlap, readRows, settle, under, WHOLE, withRoom } from "@/vision/things";
import { boxAt, kindOf, row, seen } from "./helpers";

describe("boxes", () => {
  it("measures overlap", () => {
    expect(overlap(boxAt(0.5, 0.5), boxAt(0.5, 0.5))).toBeCloseTo(1);
    expect(overlap(boxAt(0.4, 0.5), boxAt(0.5, 0.5))).toBeCloseTo(1 / 3);
    expect(overlap(boxAt(0.2, 0.5), boxAt(0.8, 0.5))).toBe(0);
  });

  it("adds room around a box, but not outside the picture", () => {
    const middle = withRoom(boxAt(0.5, 0.5));
    expect([middle.x, middle.w]).toEqual([expect.closeTo(0.38), expect.closeTo(0.24)]);
    const corner = withRoom({ x: 0, y: 0.9, w: 0.1, h: 0.1 });
    expect(corner.x).toBe(0);
    expect(corner.y + corner.h).toBeCloseTo(1);
  });

  it("gives whole pixels inside the picture, and never none", () => {
    const size = { width: 1280, height: 720 };
    expect(inPixels(WHOLE, size)).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
    expect(inPixels({ x: 0.5, y: 0.5, w: 0.0001, h: 0.0001 }, size)).toEqual({ x: 640, y: 360, w: 1, h: 1 });
    expect(inPixels({ x: 1, y: 1, w: 0, h: 0 }, size)).toEqual({ x: 1279, y: 719, w: 1, h: 1 });
  });

  it("looks closer at a square that stays in the picture", () => {
    expect(around({ x: 0.5, y: 0.5 }, 1280, 720)).toEqual({ x: 0.359375, y: 0.25, w: 0.28125, h: 0.5 });
    const corner = around({ x: 1, y: 0 }, 1280, 720);
    expect(corner.x + corner.w).toBeCloseTo(1);
    expect(corner.y).toBe(0);
  });
});

describe("readRows", () => {
  it("keeps the best thing and the best person or animal of each row, surest row first", () => {
    const [cup, lamp, cat] = [kindOf("Cup"), kindOf("Lamp"), kindOf("Cat")];
    const scores = new Float32Array(2 * 366).fill(-9);
    scores[cup] = 1;
    scores[lamp] = 0.5;
    scores[cat] = -0.5;
    scores[366 + cat] = 2;
    const rows = readRows(scores, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8], 2, 366);
    expect(rows.map(({ box }) => box)).toEqual([[2, 0.5, 0.6, 0.7, 0.8], [1, 0.1, 0.2, 0.3, 0.4]]);
    expect(rows[1]).toMatchObject({ thing: { kind: cup, score: 1 }, never: { kind: cat, score: -0.5 } });
  });
});

describe("a broken answer", () => {
  it("shows in the row, even when only one score is missing", () => {
    const scores = new Float32Array(366).fill(-9);
    scores[200] = NaN;
    expect(readRows(scores, [0.5, 0.5, 0.1, 0.1], 1, 366)[0]!.box[0]).toBeNaN();
  });
});

describe("settle", () => {
  it("leaves out what is hardly there, and keeps boxes inside the picture", () => {
    const found = settle([row("Cup", boxAt(0, 0.5)), row("Lamp", boxAt(0.5, 0.5), 0.2)]);
    expect(found).toHaveLength(1);
    expect(found[0]!.box.x).toBe(0);
    expect(found[0]!.box.w).toBeCloseTo(0.1);
  });

  it("takes two answers in one place as one thing, and keeps the surer", () => {
    const found = settle([row("Tablet", boxAt(0.51, 0.5), 0.6), row("Cell Phone", boxAt(0.5, 0.5), 0.8)]);
    expect(found.map(({ kind }) => kind)).toEqual([kindOf("Cell Phone")]);
  });

  it("keeps a hand and the phone that fills it", () => {
    expect(settle([row("Person", boxAt(0.5, 0.5, 0.5)), row("Cell Phone", boxAt(0.5, 0.5, 0.48))])).toHaveLength(2);
  });

  it("doubts what may be an animal, in one answer or in two", () => {
    expect(settle([row("Stuffed Toy", boxAt(0.5, 0.5), 0.6, ["Dog", 0.4])])[0]!.doubt).toBe(true);
    const two = settle([row("Stuffed Toy", boxAt(0.5, 0.5), 0.6), row("Dog", boxAt(0.5, 0.5), 0.4)]);
    expect(two).toHaveLength(1);
    expect(two[0]!.doubt).toBe(true);
    expect(settle([row("Stuffed Toy", boxAt(0.5, 0.5), 0.4, ["Dog", 0.6])])[0]).toMatchObject({ kind: kindOf("Dog"), doubt: false });
  });
});

describe("under the finger", () => {
  const at = { x: 0.5, y: 0.5 };
  const name = (...all: Parameters<typeof under>) => under(...all)?.kind;

  it("takes the smaller of two things that lie on each other", () => {
    expect(name([seen("Laptop", boxAt(0.5, 0.5, 0.6)), seen("Mouse", boxAt(0.52, 0.5, 0.1))], at)).toBe(kindOf("Mouse"));
  });
  it("takes the nearer middle when two are about as large", () => {
    expect(name([seen("Cup", boxAt(0.58, 0.5, 0.19)), seen("Bottle", boxAt(0.5, 0.5, 0.2))], at)).toBe(kindOf("Bottle"));
  });
  it("takes the phone a person holds, even when only a hand shows, or a person is on its screen", () => {
    const phone = seen("Cell Phone", boxAt(0.5, 0.5, 0.3));
    for (const size of [0.9, 0.3, 0.05]) expect(name([phone, seen("Person", boxAt(0.5, 0.5, size))], at)).toBe(phone.kind);
  });
  it("takes the person on the couch, the cat on the laptop and the laptop on the bed", () => {
    expect(name([seen("Couch", boxAt(0.5, 0.5, 0.9)), seen("Person", boxAt(0.5, 0.5, 0.4))], at)).toBe(kindOf("Person"));
    expect(name([seen("Laptop", boxAt(0.5, 0.5, 0.9)), seen("Cat", boxAt(0.5, 0.5, 0.4))], at)).toBe(kindOf("Cat"));
    expect(name([seen("Bed", boxAt(0.5, 0.5, 0.5)), seen("Laptop", boxAt(0.6, 0.5, 0.5))], at)).toBe(kindOf("Laptop"));
  });
  it("does not let a weak guess win over a person", () => {
    expect(name([seen("Person", boxAt(0.5, 0.5, 0.36)), seen("Necklace", boxAt(0.6, 0.5, 0.35), 0.32)], at)).toBe(kindOf("Person"));
  });
});

describe("deciding a tap", () => {
  const at = { x: 0.5, y: 0.5 };
  const look = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

  it("takes a thing that has a box without a closer look", () => {
    const cup = seen("Cup", boxAt(0.5, 0.5));
    expect(decide([cup], at)).toBe(cup);
  });

  it("finds a thing without a box in the closer look, and gives its place in the whole picture", () => {
    const found = decide([], at, look, [seen("Watch", { x: 0.4, y: 0.4, w: 0.2, h: 0.2 })]);
    expect(found).toMatchObject({ kind: kindOf("Watch"), box: { x: 0.45, y: 0.45, w: 0.1, h: 0.1 } });
  });

  it("forgives a finger just beside one thing, but not between two", () => {
    const left = seen("Cup", { x: 0.28, y: 0.4, w: 0.2, h: 0.2 });
    const right = seen("Cup", { x: 0.52, y: 0.4, w: 0.2, h: 0.2 });
    expect(decide([], at, look, [left])).toMatchObject({ kind: left.kind });
    expect(decide([], at, look, [left, right])).toBe("closer");
  });

  it("gives nothing for background, far from everything", () => {
    expect(decide([], at, look, [])).toBe("nothing");
    expect(decide([], at, look, [seen("Cup", boxAt(0.1, 0.1, 0.1))])).toBe("nothing");
    // An empty table gave this in a real run: a faint answer about the whole picture.
    for (const name of ["Ship", "Book"] as const) expect(decide([seen(name, boxAt(0.5, 0.49, 1, 0.96), 0.24)], at, look, [])).toBe("nothing");
  });

  it("asks to move closer for something faint, or something that does not fit in the closer look", () => {
    expect(decide([], at, look, [seen("Cup", boxAt(0.5, 0.5), 0.2)])).toBe("closer");
    expect(decide([seen("Picture/Frame", boxAt(0.5, 0.5, 0.5), 0.17)], at, look, [])).toBe("closer");
    expect(decide([], at, look, [seen("Cup", { x: 0, y: 0.2, w: 0.7, h: 0.5 })])).toBe("closer");
  });

  it("gives nothing for a person, an animal or a paper", () => {
    for (const name of ["Person", "Cat", "Notepaper"] as const) {
      expect(decide([seen(name, boxAt(0.5, 0.5))], at)).toBe("nothing");
      expect(decide([], at, look, [seen(name, boxAt(0.5, 0.5))])).toBe("nothing");
    }
  });

  it("finds what a person wears only when it is clear", () => {
    const person = seen("Person", boxAt(0.5, 0.5, 0.8));
    const watch = (sure: number, doubt = false) => [seen("Watch", boxAt(0.5, 0.5), sure, doubt)];
    expect(decide([person], at, look, watch(0.8))).toMatchObject({ kind: kindOf("Watch") });
    expect(decide([person], at, look, watch(0.45))).toBe("nothing");
    expect(decide([person], at, look, watch(0.8, true))).toBe("nothing");
    expect(decide([person], at, look, [seen("Book", boxAt(0.5, 0.5))])).toBe("nothing");
    expect(decide([person], at, look, [])).toBe("nothing");
  });

  it("finds what lies on something big, and never sends the big thing when it cannot tell what that is", () => {
    const fridge = seen("Refrigerator", boxAt(0.5, 0.5, 0.9));
    const after = (...closer: Parameters<typeof seen>[]) => decide([fridge], at, look, closer.map((one) => seen(...one)));
    expect(after()).toBe(fridge);
    expect(believed(fridge)).toBe("other");
    expect(after(["Refrigerator", boxAt(0.5, 0.5, 1)])).toBe(fridge);
    expect(after(["Clock", boxAt(0.5, 0.5)])).toMatchObject({ kind: kindOf("Clock") });
    expect(after(["Cat", boxAt(0.5, 0.5)])).toBe("nothing");
    for (const unclear of [after(["Cat", boxAt(0.5, 0.5), 0.4]), after(["Cup", boxAt(0.5, 0.5), 0.2]), after(["Cup", { x: 0, y: 0.3, w: 0.6, h: 0.4 }])]) {
      if (typeof unclear === "string") throw new Error("expected the fridge");
      expect(unclear.kind).toBe(fridge.kind);
      expect(believed(unclear)).toBeNull();
    }
  });

  it("does not believe a weak or doubtful kind", () => {
    expect(believed(seen("Cup", WHOLE, 0.5))).toBe("other");
    expect(believed(seen("Cup", WHOLE, 0.49))).toBeNull();
    expect(believed(seen("Cup", WHOLE, 0.9, true))).toBeNull();
    expect(believed(seen("Traffic Sign", WHOLE, 0.9))).toBeNull();
  });

  it("clips a box that lies outside to nothing", () => {
    expect(clip({ x: 1.2, y: 0, w: 0.1, h: 0.1 }).w).toBe(0);
  });
});
