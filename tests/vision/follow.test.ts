import { describe, expect, it } from "vitest";
import { startFollowing } from "@/vision/follow";
import { middle } from "@/vision/things";
import { boxAt, seen } from "./helpers";

const ids = (things: { id: number }[]) => things.map(({ id }) => id);

describe("following", () => {
  it("shows at most six things, ours first and furniture last", () => {
    const { follow } = startFollowing();
    const many = [seen("Desk", boxAt(0.5, 0.5, 0.9), 0.99), ...[0.1, 0.2, 0.3, 0.4, 0.6, 0.7].map((x) => seen("Cup", boxAt(x, 0.2, 0.05), 0.95)), seen("Watch", boxAt(0.8, 0.8, 0.05), 0.5)];
    const things = follow(many);
    expect(things).toHaveLength(6);
    expect(things.map(({ category }) => category).filter((category) => category === "watch")).toHaveLength(1);
    expect(things.every(({ box }) => box.w < 0.5)).toBe(true);
  });

  it("does not let the sixth and seventh thing take turns", () => {
    const { follow } = startFollowing();
    const cups = (last: number) => [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((x, i) => seen("Cup", boxAt(x, 0.2, 0.08), i === 5 ? last : 0.9));
    const lamp = seen("Lamp", boxAt(0.5, 0.8, 0.1), 0.65);
    const first = ids(follow([...cups(0.7), lamp]));
    expect(ids(follow([...cups(0.6), lamp]))).toEqual(first);
  });

  it("keeps a number through three missing pictures, and gives a new one after four", () => {
    for (const [gap, same] of [[3, true], [4, false]] as const) {
      const { follow } = startFollowing();
      const cup = seen("Cup", boxAt(0.5, 0.5));
      const [first] = follow([cup]);
      for (let i = 0; i < gap; i++) expect(follow([])).toHaveLength(i < 3 ? 1 : 0);
      expect(follow([cup])[0]!.id === first!.id).toBe(same);
    }
  });

  it.each([["Cup", "Cup"], ["Cup", "Cell Phone"]] as const)("does not mix up a %s and a %s that cross", (one, two) => {
    const { follow } = startFollowing();
    const at = (step: number) => [0.1 + step * 0.05, 0.9 - step * 0.05] as const;
    const start = follow([seen(one, boxAt(at(0)[0], 0.5, 0.15)), seen(two, boxAt(at(0)[1], 0.52, 0.15))]);
    let end = start;
    // In the middle the model sees only one of the two.
    for (let step = 1; step <= 16; step++) {
      const [a, b] = [seen(one, boxAt(at(step)[0], 0.5, 0.15)), seen(two, boxAt(at(step)[1], 0.52, 0.15))];
      end = follow(step === 8 ? [a] : [b, a]);
    }
    const middle = (id: number) => { const { box } = end.find((thing) => thing.id === id)!; return box.x + box.w / 2; };
    expect(end).toHaveLength(2);
    expect(middle(start[0]!.id)).toBeCloseTo(0.9, 1);
    expect(middle(start[1]!.id)).toBeCloseTo(0.1, 1);
  });

  it("keeps the number of a small thing that jumps its own width, as in a moving hand", () => {
    const { follow } = startFollowing();
    const [first] = follow([seen("Watch", boxAt(0.3, 0.5, 0.05))]);
    expect(ids(follow([seen("Watch", boxAt(0.35, 0.5, 0.05))]))).toEqual([first!.id]);
  });

  it.each([0.2, 0.5])("keeps the number of a thing that moved from %s, stopped and went missing for three pictures, also near the edge", (from) => {
    const { follow } = startFollowing();
    const cup = (step: number) => seen("Cup", boxAt(from + step * 0.08, 0.5, 0.1));
    const first = ids(follow([cup(0)]));
    for (let step = 1; step <= 5; step++) expect(ids(follow([cup(step)]))).toEqual(first);
    for (let i = 0; i < 3; i++) follow([]);
    expect(ids(follow([cup(5)]))).toEqual(first);
  });

  it("moves the box of a missing thing on at its real speed, also after two sightings", () => {
    const { follow } = startFollowing();
    for (const x of [0.2, 0.28]) follow([seen("Watch", boxAt(x, 0.5, 0.1))]);
    expect(follow([])[0]!.box.x + 0.05).toBeCloseTo(0.36);
  });

  it("numbers the tapped things as the look at the same picture does, before and after it, in thousands of made-up pictures", () => {
    let seed = 3;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    let numbered = 0;
    for (let film = 0; film < 500; film++) {
      const { follow, idOf } = startFollowing();
      // A row of things that move together, about as far as they are apart.
      const kinds = Array.from({ length: 4 }, () => (random() < 0.8 ? "Cup" : "Watch"));
      const by = (random() - 0.5) * 0.3;
      for (let frame = 0; frame < 6; frame++) {
        const picture = kinds.map((kind, i) => seen(kind, boxAt(0.3 + i * 0.13 + frame * by + random() * 0.03, 0.5, 0.1), 0.32 + random() * 0.6)).filter(() => random() < 0.8);
        const tap = () => picture.map((one) => idOf({ ...one, doubt: random() < 0.5 }, picture));
        const before = random() < 0.5 ? tap() : undefined;
        const shown = ids(follow(picture));
        const after = tap();
        numbered += after.length;
        expect(new Set(after).size).toBe(after.length);
        if (before) expect(after).toEqual(before);
        // Whatever has a box and is in the picture has the number of its tap. The others are missing for a moment.
        const things = follow(picture);
        expect(tap()).toEqual(after);
        for (const [i, id] of after.entries()) {
          const box = things.find((thing) => thing.id === id)?.box;
          if (shown.includes(id) && box) expect(Math.abs(box.x + box.w / 2 - middle(picture[i]!.box).x)).toBeLessThan(0.1);
        }
      }
    }
    expect(numbered).toBeGreaterThan(5000);
  });

  it("keeps the number of a weak thing that was tapped while the picture stands still", () => {
    const { follow, idOf } = startFollowing();
    const picture = [seen("Watch", boxAt(0.5, 0.5, 0.1), 0.35)];
    follow(picture);
    // The closer look gives it a slightly different box, and is surer.
    const tapped = seen("Watch", boxAt(0.505, 0.5, 0.1), 0.8);
    const id = idOf(tapped, picture);
    for (let i = 0; i < 6; i++) expect(follow(picture)).toEqual([]);
    expect(idOf(tapped, picture)).toBe(id);
  });

  // Shares of the picture per frame, for a watch that is 0.1 wide.
  const speeds = Array.from({ length: 11 }, (_, i) => i / 100);
  it.each([1, 2, 3].flatMap((gap) => speeds.map((speed) => [speed, gap] as const)))("keeps the number of a watch that moves %s per frame, was seen twice, and is missing in %i", (speed, gap) => {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0.7, 0.7]] as const) {
      const { follow } = startFollowing();
      const from = dx < 0 ? 0.8 : 0.2;
      const at = (frame: number) => seen("Watch", boxAt(from + dx * speed * frame, 0.2 + dy * speed * frame, 0.1));
      const first = ids(follow([at(0)]));
      expect(ids(follow([at(1)]))).toEqual(first);
      for (let i = 0; i < gap; i++) follow([]);
      expect(ids(follow([at(2 + gap)]))).toEqual(first);
    }
  });

  it.each([1, 2, 3])("keeps the number of a watch that lay still, then moves, and is missing in %i", (gap) => {
    for (const speed of speeds) {
      const { follow } = startFollowing();
      const at = (moves: number) => seen("Watch", boxAt(0.2 + speed * moves, 0.5, 0.1));
      const first = ids(follow([at(0)]));
      for (const moves of [0, 0, 0, 1]) expect(ids(follow([at(moves)]))).toEqual(first);
      for (let i = 0; i < gap; i++) follow([]);
      expect(ids(follow([at(2 + gap)]))).toEqual(first);
    }
  });

  it("does not mix up a row of the same things when the camera moves along it", () => {
    const { follow } = startFollowing();
    const row = (step: number) => [0.05, 0.2, 0.35].map((x) => seen("Cup", boxAt(x + step, 0.5, 0.1)));
    const first = ids(follow(row(0)));
    // Faster and faster, until each stands where the next one was.
    for (const step of [0.06, 0.16, 0.28, 0.42, 0.57]) expect(ids(follow(row(step).toReversed()))).toEqual(first);
  });

  it("drops the box at once when a thing that stopped turns out to be a pet", () => {
    const { follow } = startFollowing();
    for (let step = 0; step <= 5; step++) follow([seen("Stuffed Toy", boxAt(0.2 + step * 0.08, 0.5, 0.1))]);
    expect(follow([seen("Dog", boxAt(0.6, 0.5, 0.1))])).toEqual([]);
  });

  it("calms a shaking box and stays close to a moving one", () => {
    const still = startFollowing();
    let [low, high] = [1, 0];
    for (let i = 0; i < 30; i++) {
      const { x } = still.follow([seen("Cup", boxAt(0.5 + (i % 2 ? 0.002 : -0.002), 0.5))])[0]!.box;
      if (i > 5) [low, high] = [Math.min(low, x), Math.max(high, x)];
    }
    expect(high - low).toBeLessThan(0.004 * 0.5);

    const moving = startFollowing();
    for (let i = 0; i < 20; i++) {
      const x = 0.2 + i * 0.03;
      // Never more than 3% of its own width behind.
      expect(Math.abs(moving.follow([seen("Cup", boxAt(x, 0.5))])[0]!.box.x + 0.1 - x)).toBeLessThan(0.2 * 0.03);
    }
  });

  it("starts a box at 40% and keeps it down to 30%, so it does not flicker", () => {
    const { follow } = startFollowing();
    const cup = (sure: number) => seen("Cup", boxAt(0.5, 0.5), sure);
    expect(follow([cup(0.35)])).toEqual([]);
    const [first] = follow([cup(0.45)]);
    expect(first!.category).toBeNull();
    for (let i = 0; i < 10; i++) expect(ids(follow([cup(0.35)]))).toEqual([first!.id]);
  });

  it("does not change what a thing is after one odd answer, but does after a surer one", () => {
    const { follow } = startFollowing();
    const place = boxAt(0.5, 0.5);
    const [first] = follow([seen("Cell Phone", place, 0.8)]);
    expect(follow([seen("Tablet", place, 0.6)])).toMatchObject([{ id: first!.id, category: "phone" }]);
    expect(follow([seen("Tablet", place, 0.9)])).toMatchObject([{ id: first!.id, category: "tablet" }]);
  });

  it("gives people, pets, papers and doubtful things no box, and removes one at once when it turns out to be a pet", () => {
    const { follow } = startFollowing();
    const place = boxAt(0.5, 0.5);
    expect(follow([seen("Person", place), seen("Cat", boxAt(0.2, 0.2)), seen("Notepaper", boxAt(0.8, 0.8)), seen("Stuffed Toy", boxAt(0.8, 0.2), 0.6, true)])).toEqual([]);
    expect(follow([seen("Stuffed Toy", place)])).toHaveLength(1);
    expect(follow([seen("Dog", place)])).toEqual([]);
  });

  it("keeps the box of a phone that is missing for a moment in the hand that holds it", () => {
    const { follow } = startFollowing();
    const hand = seen("Person", boxAt(0.5, 0.5, 0.32));
    follow([hand, seen("Cell Phone", boxAt(0.5, 0.5, 0.3))]);
    expect(follow([hand])).toHaveLength(1);
  });

  it("lets go of what leaves the picture", () => {
    const { follow } = startFollowing();
    for (const x of [0.7, 0.8, 0.9, 1]) follow([seen("Cup", clipRight(x))]);
    expect(follow([])).toEqual([]);
  });
  const clipRight = (x: number) => ({ x: x - 0.1, y: 0.4, w: Math.min(0.2, 1.1 - x), h: 0.2 });

  it("knows the number of what is tapped, and never uses one twice", () => {
    const { follow, idOf, forget } = startFollowing();
    const [cup] = follow([seen("Cup", boxAt(0.5, 0.5))]);
    expect(idOf(seen("Cup", boxAt(0.51, 0.5)))).toBe(cup!.id);
    const other = idOf(seen("Cup", boxAt(0.1, 0.1)));
    expect(other).not.toBe(cup!.id);
    forget();
    const [again] = follow([seen("Cup", boxAt(0.5, 0.5))]);
    expect([cup!.id, other]).not.toContain(again!.id);
  });
});
