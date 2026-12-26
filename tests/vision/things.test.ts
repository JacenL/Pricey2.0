import { describe, expect, it } from "vitest";
import { isNever, isPortable, PERSON } from "@/vision/kinds";
import { around, believed, clip, decide, FAINT, holds, inPixels, needsCloserLook, overlap, readRows, SEEN, settle, SHOW, under, WHOLE, withRoom, type Row, onPixels } from "@/vision/things";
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

describe("the second guess of one answer", () => {
  it("is the best thing of another category, and makes the kind unknown when it is about as sure", () => {
    const [cup, bottle, phone] = [kindOf("Cup"), kindOf("Bottle"), kindOf("Cell Phone")];
    const answer = (second: number) => {
      const scores = new Float32Array(366).fill(-9);
      [scores[phone], scores[cup], scores[bottle]] = [1, second, second - 1];
      return readRows(scores, [0.5, 0.5, 0.2, 0.2], 1, 366);
    };
    expect(answer(0.5)[0]).toMatchObject({ thing: { kind: phone, score: 1 }, rival: { kind: cup, score: 0.5 } });
    expect(believed(settle(answer(0.5))[0]!)).toBeNull();
    expect(believed(settle(answer(-2))[0]!)).toBe("phone");
  });
});

describe("a broken answer", () => {
  it("shows in the row, even when only one score is missing", () => {
    const scores = new Float32Array(366).fill(-9);
    scores[200] = NaN;
    expect(readRows(scores, [0.5, 0.5, 0.1, 0.1], 1, 366)[0]!.box[0]).toBeNaN();
  });
  it("is left out, however sure the rest of it is: the missing number may be the one for a person", () => {
    const scores = new Float32Array(366).fill(-9);
    scores[kindOf("Camera")] = 3;
    expect(settle(readRows(scores, [0.5, 0.5, 0.1, 0.1], 1, 366))).toHaveLength(1);
    scores[kindOf("Person")] = NaN;
    expect(settle(readRows(scores, [0.5, 0.5, 0.1, 0.1], 1, 366))).toEqual([]);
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
    expect(two).toMatchObject([{ kind: kindOf("Stuffed Toy"), doubt: true }, { kind: kindOf("Dog"), doubt: false }]);
    // A faint one is no reason to doubt, and an animal itself is never doubted.
    expect(settle([row("Dog", boxAt(0.5, 0.5), 0.6), row("Cat", boxAt(0.5, 0.5), 0.2)], FAINT).map(({ doubt }) => doubt)).toEqual([false, false]);
    expect(settle([row("Stuffed Toy", boxAt(0.5, 0.5), 0.6), row("Dog", boxAt(0.5, 0.5), 0.2)], FAINT)).toMatchObject([{ kind: kindOf("Stuffed Toy"), doubt: false }]);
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
  it("never takes furniture, a car or anything else too big to hold when a person, an animal or a paper is there", () => {
    for (const never of ["Person", "Cat", "Notepaper"] as const) {
      for (const big of ["Chair", "Couch", "Car", "Refrigerator", "Street Lights", "Traffic Sign", "Blackboard/Whiteboard"] as const) {
        for (const size of [0.5, 0.1]) expect(name([seen(never, boxAt(0.5, 0.5, 0.8), 0.6), seen(big, boxAt(0.5, 0.5, size), 0.99)], at)).toBe(kindOf(never));
      }
      for (const small of ["Watch", "Cup", "Book", "Wallet/Purse"] as const) expect(name([seen(never, boxAt(0.5, 0.5, 0.8)), seen(small, boxAt(0.5, 0.5, 0.1))], at)).toBe(kindOf(small));
    }
  });
  it("never takes a thing about as large as the animal or the paper under the finger, however near its middle is", () => {
    const at = { x: 0.5, y: 0.5 };
    for (const name of ["Cat", "Dog", "Notepaper"] as const) {
      const animal = seen(name, boxAt(0.59, 0.5, 0.4));
      for (const size of [0.35, 0.4, 0.48, 0.9]) for (const order of [0, 1]) {
        const laptop = seen("Laptop", boxAt(0.5, 0.5, size));
        const scene = order ? [animal, laptop] : [laptop, animal];
        expect(decide(scene, at), `${name} ${size}`).toBe("nothing");
        expect(decide([], at, WHOLE, scene), `${name} ${size}, closer look`).toBe("nothing");
      }
      // What it wears is clearly smaller.
      expect(decide([animal, seen("Watch", boxAt(0.5, 0.5, 0.1))], at)).toMatchObject({ kind: kindOf("Watch") });
    }
  });

  it("does not let a weak guess win over a person", () => {
    expect(name([seen("Person", boxAt(0.5, 0.5, 0.36)), seen("Necklace", boxAt(0.6, 0.5, 0.35), 0.32)], at)).toBe(kindOf("Person"));
  });
  it("gives the person instead of a ladder or a held thing more than twice their area, in the first and closer look", () => {
    const person = seen("Person", boxAt(0.5, 0.5, 0.3), 0.99);
    const ladder = seen("Ladder", boxAt(0.5, 0.5, 0.9), 0.9);
    const look = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    expect(name([person, ladder], at)).toBe(person.kind);
    expect(decide([person, ladder], at)).toBe("nothing");
    expect(decide([person, ladder], at, look, [seen("Ladder", boxAt(0.5, 0.5, 0.5), 0.9)])).toBe("nothing");
    // Person area is 0.09, twice is 0.18.
    const justUnder = seen("Cup", boxAt(0.5, 0.5, Math.sqrt(0.175)), 0.9);
    const justOver = seen("Cup", boxAt(0.5, 0.5, Math.sqrt(0.185)), 0.9);
    expect(name([person, justUnder], at)).toBe(justUnder.kind);
    expect(name([person, justOver], at)).toBe(person.kind);
    // Phone somewhat bigger than the hand that holds it (within twice the area) still wins.
    const hand = seen("Person", boxAt(0.5, 0.5, 0.25), 0.99);
    const phone = seen("Cell Phone", boxAt(0.5, 0.5, 0.32), 0.9);
    expect(name([hand, phone], at)).toBe(phone.kind);
    // Closer look: big held thing > 2x person area in whole picture cannot win even if person is absent in closer look.
    expect(decide([person], at, look, [seen("Cup", boxAt(0.5, 0.5, 0.9), 0.9)])).toBe("nothing");
    // Closer look: held thing <= 2x person area still wins.
    expect(decide([person], at, look, [seen("Cup", boxAt(0.5, 0.5, 0.7), 0.9)])).toMatchObject({ kind: kindOf("Cup") });
    // Tap beside the person still gives the ladder.
    expect(name([person, ladder], { x: 0.15, y: 0.5 })).toBe(ladder.kind);
    expect(decide([person, ladder], { x: 0.15, y: 0.5 })).toBe(ladder);
    expect(decide([person, ladder], { x: 0.15, y: 0.5 }, { x: 0, y: 0.25, w: 0.5, h: 0.5 }, [seen("Ladder", boxAt(0.3, 0.5, 0.5), 0.9)])).toMatchObject({ kind: ladder.kind });
  });
  it("lets a screen beat a person mostly inside it, but not other large things or a laptop barely touching", () => {
    const look = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    // Person 0.05 mostly inside a phone 0.3: phone wins (also in closer look).
    const small = seen("Person", boxAt(0.5, 0.5, 0.05), 0.99);
    const phone = seen("Cell Phone", boxAt(0.5, 0.5, 0.3), 0.9);
    expect(name([small, phone], at)).toBe(phone.kind);
    expect(decide([small, phone], at)).toBe(phone);
    expect(decide([small], at, look, [seen("Cell Phone", boxAt(0.5, 0.5, 0.6), 0.9)])).toMatchObject({ kind: phone.kind });
    // Umbrella, surfboard and suitcase (Luggage) of 0.9 around a person of 0.3 give nothing.
    const person = seen("Person", boxAt(0.5, 0.5, 0.3), 0.99);
    for (const big of ["Umbrella", "Surfboard", "Luggage"] as const) {
      const around = seen(big, boxAt(0.5, 0.5, 0.9), 0.9);
      expect(name([person, around], at)).toBe(person.kind);
      expect(decide([person, around], at)).toBe("nothing");
      expect(decide([person], at, look, [seen(big, boxAt(0.5, 0.5, 0.9), 0.9)])).toBe("nothing");
    }
    // A laptop of 0.3 beside and barely touching a smaller person (0.15) gives nothing on the person.
    const smaller = seen("Person", boxAt(0.5, 0.5, 0.15), 0.99);
    const beside = seen("Laptop", { x: 0.49, y: 0.35, w: 0.3, h: 0.3 }, 0.9);
    expect(name([smaller, beside], at)).toBe(smaller.kind);
    expect(decide([smaller, beside], at)).toBe("nothing");
    expect(decide([smaller], at, look, [seen("Laptop", { x: 0.48, y: 0.2, w: 0.6, h: 0.6 }, 0.9)])).toBe("nothing");
  });
});

describe("deciding a tap", () => {
  const at = { x: 0.5, y: 0.5 };
  const look = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

  it("takes a thing that has a box without a closer look", () => {
    const cup = seen("Cup", boxAt(0.5, 0.5));
    expect(decide([cup], at)).toBe(cup);
  });

  it("gives nothing for a toy as large as the dog there, also when a person is there too", () => {
    const at = { x: 0.5, y: 0.5 };
    const whole = [seen("Dog", boxAt(0.5, 0.5, 0.3), 0.98), seen("Person", boxAt(0.5, 0.5, 0.26), 0.8)];
    const toy = (size: number) => [seen("Stuffed Toy", boxAt(0.5, 0.5, size), 0.95)];
    expect(decide(whole, at, look, toy(0.6))).toBe("nothing");
    expect(decide(whole, at, look, toy(0.2))).toMatchObject({ kind: kindOf("Stuffed Toy") });
  });

  it("always looks closer at something that was too weak for a box of its own", () => {
    const at = { x: 0.5, y: 0.5 };
    for (const sure of [0.3, 0.35, 0.39]) expect(needsCloserLook([seen("Cup", boxAt(0.5, 0.5, 0.3), sure)], at)).toBe(true);
    expect(needsCloserLook([seen("Cup", boxAt(0.5, 0.5, 0.3), 0.4)], at)).toBe(false);
    const cup = seen("Cup", boxAt(0.5, 0.5, 0.3), 0.35);
    expect(decide([cup], at, look, [seen("Cat", boxAt(0.5, 0.5, 0.6))])).toBe("nothing");
    expect(decide([cup], at, look, [])).toEqual(cup); // its kind is not believed, so the app asks first
    expect(believed(cup)).toBeNull();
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
    // Real pictures are full of barely visible "people". They do not count next to something surer.
    expect(decide([], at, look, [seen("Cup", boxAt(0.5, 0.5), 0.28), seen("Person", boxAt(0.5, 0.5, 0.3), 0.16)])).toBe("closer");
    expect(decide([], at, look, [seen("Cup", boxAt(0.5, 0.5), 0.16), seen("Person", boxAt(0.5, 0.5, 0.3), 0.28)])).toBe("nothing");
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
    expect(decide([person], at, look, [seen("Book", boxAt(0.5, 0.5))])).toMatchObject({ kind: kindOf("Book") });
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
    expect(after(["Cat", boxAt(0.5, 0.5), 0.4])).toBe("nothing");
    const unclear = after(["Cup", boxAt(0.5, 0.5), 0.2]);
    if (typeof unclear === "string") throw new Error("expected the fridge");
    expect(unclear.kind).toBe(fridge.kind);
    expect(believed(unclear)).toBeNull();
    // Clearly a cup, but cut off: either may have been meant, so not even a question about the fridge (S2.3).
    expect(after(["Cup", { x: 0, y: 0.3, w: 0.6, h: 0.4 }])).toBe("closer");
  });

  it("gives nothing for a person on or in front of something big, with or without a weak guess there", () => {
    const [sure, behind] = [seen("Person", boxAt(0.5, 0.5, 0.8), 0.99), seen("Chair", boxAt(0.5, 0.5, 0.5), 0.8)];
    expect(needsCloserLook([sure, behind], at)).toBe(true);
    expect(decide([sure, behind], at, look, [])).toBe("nothing");
    expect(decide([sure, behind], at, look, [behind])).toBe("nothing");
    expect(decide([sure, behind], at, look, [seen("Watch", boxAt(0.5, 0.5))])).toMatchObject({ kind: kindOf("Watch") });
    const chair = seen("Chair", boxAt(0.5, 0.5, 0.5), 0.8);
    const person = seen("Person", boxAt(0.5, 0.5, 0.8));
    for (const guess of [seen("Necklace", boxAt(0.5, 0.5), 0.35), seen("Necklace", boxAt(0.5, 0.5), 0.8, true)]) {
      expect(decide([person, chair], at, look, [guess])).toBe("nothing");
      expect(decide([chair], at, look, [guess, person])).toBe("nothing");
    }
  });

  it("gives nothing for a person who fills the chair, even when the model is surer of the chair", () => {
    const place = boxAt(0.5, 0.5, 0.6);
    for (const rows of [[row("Chair", place), row("Person", place, 0.6), row("Cat", place, 0.55), row("Person", place, 0.5)], [row("Chair", place, 0.9, ["Person", 0.6])]]) {
      const all = settle(rows, FAINT);
      expect(all.filter(({ kind }) => kind === kindOf("Person"))).toHaveLength(1);
      expect(all.find(({ kind }) => kind === kindOf("Chair"))!.doubt).toBe(true);
      expect(decide(all, at, look, [])).toBe("nothing");
    }
  });

  it("cannot tell which of two things was meant when the finger is between them", () => {
    const cup = seen("Cup", boxAt(0.4375, 0.5, 0.25));
    const bottle = seen("Bottle", boxAt(0.5625, 0.5, 0.25));
    const table = seen("Desk", boxAt(0.5, 0.5, 0.9));
    const ring = seen("Ring", boxAt(0.5, 0.5, 0.1));
    for (const two of [[cup, bottle], [bottle, cup]]) {
      // In the closer look, whatever the first look had there.
      for (const first of [[], [table], two]) expect(decide(first, at, look, two)).toBe("closer");
      expect(decide([seen("Person", boxAt(0.5, 0.5, 0.9))], at, look, two)).toBe("closer");
      // In the first look: it is not settled, and seeing only one of them afterwards does not settle it either.
      expect(needsCloserLook(two, at)).toBe(true);
      expect(decide(two, at)).toBe("closer");
      expect(decide(two, at, look, [])).toBe("closer");
      expect(decide(two, at, look, [seen("Cup", boxAt(0.375, 0.5, 0.5))])).toBe("closer");
      expect(decide(two, at, look, [seen("Cup", boxAt(0.39, 0.5, 0.5))])).toBe("closer");
      expect(decide(two, at, look, [seen("Ring", { x: 0, y: 0.4, w: 0.51, h: 0.2 })])).toBe("closer");
      // Something much smaller on top of both does, and so does a person.
      expect(decide(two, at, look, [ring])).toMatchObject({ kind: ring.kind });
      expect(decide(two, at, look, [seen("Person", boxAt(0.5, 0.5, 0.9))])).toBe("nothing");
    }
  });

  it("takes the big thing when the closer look sees two parts of it, and asks to move closer when one is another kind", () => {
    const fridge = seen("Refrigerator", boxAt(0.5, 0.5, 0.9));
    expect(decide([fridge], at, look, [seen("Refrigerator", boxAt(0.4375, 0.5, 0.25)), seen("Oven", boxAt(0.5625, 0.5, 0.25))])).toBe("closer");
    expect(decide([fridge], at, look, [seen("Refrigerator", boxAt(0.4375, 0.5, 0.25)), seen("Refrigerator", boxAt(0.5625, 0.5, 0.25))])).toBe(fridge);
  });

  it("asks to move closer when two other big things stand before a big one", () => {
    const fridge = seen("Refrigerator", boxAt(0.5, 0.5, 0.9));
    for (const [one, other] of [["Chair", "Stroller"], ["Bicycle", "Couch"]] as const) {
      expect(decide([fridge], at, look, [seen(one, boxAt(0.4375, 0.5, 0.25)), seen(other, boxAt(0.5625, 0.5, 0.25))])).toBe("closer");
    }
  });

  it("gives the same pixels for a part that already stands on whole pixels", () => {
    for (const [width, height] of [[1000, 1000], [1280, 720], [4032, 3024], [997, 1511]] as const) {
      for (let i = 0; i <= 500; i++) {
        const part = around({ x: i / 500, y: (i * 7 % 501) / 500 }, width, height);
        const pixels = inPixels(part, { width, height });
        expect(inPixels(onPixels(part, { width, height }), { width, height })).toEqual(pixels);
      }
    }
  });

  it("asks to move closer when the closer look cuts through something small on a big thing, however sure that is", () => {
    const cup = seen("Cup", { x: 0.3, y: 0, w: 0.4, h: 0.7 });
    for (const sure of [0.35, 0.9]) expect(decide([seen("Desk", boxAt(0.5, 0.5, 0.9), sure)], at, look, [cup])).toBe("closer");
  });

  it("cannot tell a chair from a bottle beside it that is as large", () => {
    const [chair, bottle, laptop] = [seen("Chair", boxAt(0.44, 0.5, 0.2)), seen("Bottle", boxAt(0.56, 0.5, 0.2)), seen("Laptop", boxAt(0.5, 0.5, 0.75))];
    for (const two of [[chair, bottle], [bottle, chair]]) {
      expect(needsCloserLook(two, at)).toBe(true);
      expect(decide(two, at, look, [])).toBe("closer");
    }
    // What stands on it still comes first, also when it is nearly as large.
    expect(decide([seen("Desk", boxAt(0.5, 0.5, 0.85)), laptop], at)).toBe(laptop);
  });

  it("does not send an unsure small thing when the closer look sees two big things there", () => {
    const watch = seen("Watch", boxAt(0.5, 0.5, 0.2), 0.35);
    const two = [seen("Bicycle", boxAt(0.4375, 0.5, 0.25)), seen("Stroller", boxAt(0.5625, 0.5, 0.25))];
    expect(needsCloserLook([watch], at)).toBe(true);
    expect(decide([watch], at, look, two)).toBe("closer");
  });

  it("can tell again once the finger is clearly nearer to one of them", () => {
    const [cup, bottle] = [seen("Cup", boxAt(0.4375, 0.5, 0.25)), seen("Bottle", boxAt(0.5625, 0.5, 0.25))];
    // The difference is twice the way from the middle, in boxes of 0.25 wide: 0.08 and 0.12 of a box.
    expect(needsCloserLook([cup, bottle], { x: 0.49, y: 0.5 })).toBe(true);
    expect(decide([cup, bottle], { x: 0.485, y: 0.5 })).toBe(cup);
    expect(decide([bottle, cup], { x: 0.515, y: 0.5 })).toBe(bottle);
  });

  it("gives nothing between two animals, and does not guess about weak things on a person", () => {
    const two = (one: "Cat" | "Watch", other: "Dog" | "Ring", sure: number) => [seen(one, boxAt(0.4375, 0.5, 0.25), sure), seen(other, boxAt(0.5625, 0.5, 0.25), sure)];
    expect(needsCloserLook(two("Cat", "Dog", 0.9), at)).toBe(false);
    expect(decide(two("Cat", "Dog", 0.9), at)).toBe("nothing");
    expect(decide([seen("Person", boxAt(0.5, 0.5, 0.9))], at, look, two("Watch", "Ring", 0.35))).toBe("nothing");
  });

  it("holds from the model's own answers on, where things lie on each other in almost one place", () => {
    let seed = 5;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const names = ["Person", "Dog", "Notepaper", "Watch", "Book", "Laptop", "Chair", "Car"] as const;
    const any = () => names[Math.floor(random() * names.length)]!;
    const scene = () => Array.from({ length: 2 + Math.floor(random() * 4) }, () => {
      const also = (["Person", "Dog", "Notepaper"] as const)[Math.floor(random() * 3)]!;
      return row(any(), clip(boxAt(0.4 + random() * 0.2, 0.4 + random() * 0.2, random() < 0.7 ? 0.35 + random() * 0.1 : 0.9)), 0.15 + random() * 0.8, [also, 0.02 + random() * 0.5]);
    });
    const sureOf = (score: number) => 1 / (1 + Math.exp(-score));
    const protects = (rows: Row[]) => rows.some(({ never, box: [, x, y, w, h] }) => sureOf(never.score) >= SEEN && holds(boxAt(x, y, w, h), at));
    let [there, won] = [0, 0];
    for (let i = 0; i < 20_000; i++) {
      const [whole, closer] = [scene(), scene()];
      const [first, second] = [settle(whole, FAINT), settle(closer, FAINT)];
      const again = needsCloserLook(first, at);
      if (!protects(whole) && !(again && protects(closer))) continue;
      there += 1;
      const tapped = again ? decide(first, at, look, second) : decide(first, at);
      if (typeof tapped === "string") continue;
      won += 1;
      expect(isPortable(tapped.kind)).toBe(true);
      expect(tapped.doubt).toBe(false);
      expect(tapped.sure).toBeGreaterThanOrEqual(SHOW);
    }
    expect(there).toBeGreaterThan(5000);
    expect(won).toBeGreaterThan(300);
  });

  it("gives the same answer whatever the order of the model's answers", () => {
    let seed = 11;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const names = ["Person", "Dog", "Watch", "Cell Phone", "Tablet", "Cup", "Book", "Desk", "Chair"] as const;
    // Few places, sizes and scores, so that many things are exactly as sure, as small and as near.
    const some = (...of: number[]) => of[Math.floor(random() * of.length)]!;
    const scene = () => Array.from({ length: 2 + Math.floor(random() * 4) }, () =>
      row(names[Math.floor(random() * names.length)]!, boxAt(some(0.4375, 0.5, 0.5625), some(0.4375, 0.5, 0.5625), some(0.25, 0.3, 0.6)), some(0.2, 0.35, 0.6, 0.9)));
    const answer = (whole: Row[], closer: Row[]) => {
      const [first, second] = [settle(whole, FAINT), settle(closer, FAINT)];
      return needsCloserLook(first, at) ? decide(first, at, look, second) : decide(first, at);
    };
    const raw = (rows: Row[]) => rows.map(({ thing, never, box: [, x, y, w, h] }) => {
      const best = never.score >= thing.score ? never : thing;
      return seen(names.find((one) => kindOf(one) === best.kind)!, boxAt(x, y, w, h), 1 / (1 + Math.exp(-best.score)));
    });
    for (let i = 0; i < 5000; i++) {
      const [whole, closer] = [scene(), scene()];
      const [whole2, closer2] = [whole.toReversed(), closer.toReversed()];
      expect(answer(whole2, closer2)).toEqual(answer(whole, closer));
      // Also without `settle`, which sorts.
      expect(decide(raw(whole2), at, look, raw(closer2))).toEqual(decide(raw(whole), at, look, raw(closer)));
    }
  });

  it("does not send the laptop for the edge of something that may be a dog, whichever is surer", () => {
    for (const sure of [0.8, 0.95]) {
      const all = settle([row("Laptop", boxAt(0.5, 0.5, 1)), row("Dog", boxAt(0.55, 0.5, 0.4), sure), row("Stuffed Toy", boxAt(0.5, 0.5, 0.4), 0.85)], FAINT);
      expect(decide(all, { x: 0.32, y: 0.5 })).toMatchObject({ kind: kindOf("Stuffed Toy"), doubt: true });
    }
  });

  it("gives nothing when a weak chair turns out to be a weak cat, or a faint person has something weak beside it", () => {
    expect(decide([seen("Chair", boxAt(0.5, 0.5, 0.5), 0.35)], at, look, [seen("Cat", boxAt(0.5, 0.5), 0.45)])).toBe("nothing");
    const beside = (sure: number) => seen("Cup", { x: 0.28, y: 0.4, w: 0.2, h: 0.2 }, sure);
    const person = seen("Person", boxAt(0.5, 0.5), 0.28);
    expect(decide([], at, look, [person, beside(0.35)])).toBe("nothing");
    expect(decide([person], at, look, [beside(0.35)])).toBe("nothing");
    expect(decide([], at, look, [person, beside(0.8)])).toMatchObject({ kind: kindOf("Cup") });
  });

  it("lets only something clear that can be held win over a person, an animal or a paper, in thousands of made-up scenes", () => {
    let seed = 7;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const names = ["Person", "Dog", "Notepaper", "Watch", "Cell Phone", "Traffic Sign", "Desk", "Chair", "Car"] as const;
    const scene = (least: number) => Array.from({ length: 1 + Math.floor(random() * 4) }, () => {
      const name = names[Math.floor(random() * names.length)]!;
      const box = clip(boxAt(0.3 + random() * 0.4, 0.3 + random() * 0.4, 0.05 + random() * 0.9, 0.05 + random() * 0.9));
      return seen(name, box, least + random() * (1 - least), !isNever(kindOf(name)) && random() < 0.3);
    });
    let [living, won] = [0, 0];
    for (let i = 0; i < 20_000; i++) {
      const [whole, closer] = [scene(FAINT), scene(FAINT)];
      const tapped = needsCloserLook(whole, at) ? decide(whole, at, look, closer) : decide(whole, at);
      const there = [...whole, ...(needsCloserLook(whole, at) ? closer : [])];
      if (!there.some(({ kind, box, sure }) => isNever(kind) && sure >= SEEN && holds(box, at))) continue;
      living += 1;
      if (typeof tapped === "string") continue;
      won += 1;
      // The thing as its own look saw it, because `decide` adds doubt of its own.
      const source = [...whole, ...closer].find(({ kind, sure }) => kind === tapped.kind && sure === tapped.sure)!;
      expect(source).toMatchObject({ doubt: false });
      expect(source.sure).toBeGreaterThanOrEqual(SHOW);
      expect(isPortable(source.kind)).toBe(true);
      // And it is clearly smaller than every animal and paper under the finger, in both looks.
      const inWhole = needsCloserLook(whole, at) ? closer.map((one) => ({ ...one, box: { x: look.x + one.box.x * look.w, y: look.y + one.box.y * look.h, w: one.box.w * look.w, h: one.box.h * look.h } })) : [];
      for (const { kind, sure, box } of [...whole, ...inWhole]) {
        if (isNever(kind) && kind !== PERSON && sure >= SEEN && holds(box, at)) expect(tapped.box.w * tapped.box.h * 1.4).toBeLessThan(box.w * box.h);
      }
    }
    // Both happen often enough for this to mean something.
    expect(living).toBeGreaterThan(5000);
    expect(won).toBeGreaterThan(500);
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
