import { describe, expect, it } from "vitest";
import { startFollowing } from "@/vision/follow";
import { isNever, kinds, PERSON } from "@/vision/kinds";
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

  it("keeps the number of a thing that slowed down or stopped while it was missing", () => {
    for (const gap of [1, 2, 3]) {
      for (let back = 0; back <= gap + 1; back++) {
        const { follow } = startFollowing();
        const watch = (x: number) => [seen("Watch", boxAt(x, 0.5, 0.1))];
        const [first] = follow(watch(0.2));
        follow(watch(0.3));
        for (let i = 0; i < gap; i++) follow([]);
        expect(follow(watch(0.3 + 0.1 * back)).map(({ id }) => id)).toContain(first!.id);
      }
    }
  });

  it.each([1, 2])("keeps the number of a watch that a dog hides for %i pictures, and shows no box over the dog", (hidden) => {
    const { follow } = startFollowing();
    const [watch, dog] = [seen("Watch", boxAt(0.5, 0.5, 0.2)), seen("Dog", boxAt(0.5, 0.5, 0.5))];
    const before = follow([watch]).map(({ id }) => id);
    expect(before).toHaveLength(1);
    for (let i = 0; i < hidden; i++) expect(follow([dog])).toEqual([]);
    expect(follow([watch]).map(({ id }) => id)).toEqual(before);
  });

  it("keeps the number of a thing in somebody's hand that was tapped before the first look", () => {
    const [phone, person] = [seen("Cell Phone", boxAt(0.5, 0.5, 0.3)), seen("Person", boxAt(0.5, 0.5, 0.32))];
    for (const tapped of [false, true]) {
      const { follow, idOf } = startFollowing();
      const first = tapped ? idOf(phone, [phone, person]) : undefined;
      const numbers = [[phone, person], [person], [phone, person]].map((picture) => follow(picture).map(({ id }) => id));
      expect(numbers).toEqual([numbers[0], numbers[0], numbers[0]]);
      expect(numbers[0]).toHaveLength(1);
      if (tapped) expect(numbers[0]).toEqual([first]);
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

  it("keeps the numbers of two watches that move together by their own width", () => {
    const { follow } = startFollowing();
    const at = (a: number, b: number) => [seen("Watch", boxAt(a, 0.5, 0.1)), seen("Watch", boxAt(b, 0.5, 0.1))];
    const first = ids(follow(at(0.2, 0.32)));
    expect(first).toEqual([1, 2]);
    expect(ids(follow(at(0.3, 0.42)))).toEqual(first);
    expect(ids(follow(at(0.4, 0.52)))).toEqual(first);
  });

  it("keeps numbers in a steady moving row when one leaves and another enters", () => {
    const { follow, idOf } = startFollowing();
    const row = (xs: number[]) => xs.map((x) => seen("Watch", boxAt(x, 0.5, 0.1)));
    const [id1, id2, id3] = ids(follow(row([0.1, 0.22, 0.34])));
    expect(ids(follow(row([0.2, 0.32, 0.44])))).toEqual([id1, id2, id3]);
    expect(ids(follow(row([0.3, 0.42, 0.54])))).toEqual([id1, id2, id3]);
    // id1 leaves on the left, a new watch enters on the right.
    const leaving = row([0.52, 0.64, 0.76]);
    expect(leaving.map((w) => idOf(w, leaving))).toEqual([id2, id3, 4]);
    follow(leaving);
    expect(leaving.map((w) => idOf(w, leaving))).toEqual([id2, id3, 4]);
  });

  it("keeps numbers in a still row when one disappears at one end and a new one appears at the other", () => {
    const { follow, idOf } = startFollowing();
    const row = (xs: number[]) => xs.map((x) => seen("Watch", boxAt(x, 0.5, 0.1)));
    const [id1, id2, id3] = ids(follow(row([0.2, 0.32, 0.44])));
    expect(ids(follow(row([0.2, 0.32, 0.44])))).toEqual([id1, id2, id3]);
    const shifted = row([0.32, 0.44, 0.56]);
    expect(shifted.map((w) => idOf(w, shifted))).toEqual([id2, id3, 4]);
    follow(shifted);
    expect(shifted.map((w) => idOf(w, shifted))).toEqual([id2, id3, 4]);
  });

  it("keeps numbers for rows of 2, 3 and 6 watches starting to move at once, with and without small errors", () => {
    // Fixed small errors up to 0.004 in x, y, w, h (not random).
    const errs = [
      [0.003, -0.002, 0.004, -0.001],
      [-0.004, 0.002, -0.003, 0.003],
      [0.001, 0.004, -0.002, -0.003],
      [-0.002, -0.003, 0.001, 0.004],
      [0.004, 0.001, -0.004, 0.002],
      [-0.001, -0.004, 0.002, -0.002],
    ] as const;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071]] as const;
    for (const withErr of [false, true]) {
      for (const count of [2, 3, 6]) {
        for (const step of [0.06, 0.08, 0.1]) {
          for (const [dx, dy] of dirs) {
            const { follow } = startFollowing();
            const startX = dx < 0 ? 0.85 : 0.2;
            const startY = dy < 0 ? 0.85 : 0.2;
            const frame = (shift: number, f: number) => Array.from({ length: count }, (_, i) => {
              const e = withErr ? errs[i % errs.length]! : [0, 0, 0, 0];
              const wobble = withErr ? (f % 2 === 0 ? 0.001 : -0.001) : 0;
              const along = i * 0.12;
              const bx = startX + (dy === 0 ? (dx < 0 ? -along : along) : dx * along) + dx * shift + e[0]! + wobble;
              const by = startY + (dx === 0 ? (dy < 0 ? -along : along) : dy * along) + dy * shift + e[1]! - wobble;
              return seen("Watch", boxAt(bx, by, 0.1 + e[2]!, 0.1 + e[3]!));
            });
            const first = ids(follow(frame(0, 0)));
            const label = `err=${withErr} count=${count} step=${step} dir=${dx},${dy}`;
            for (let f = 1; f < 5; f++) expect(ids(follow(frame(0, f))), `${label} f=${f}`).toEqual(first);
            expect(ids(follow(frame(step, 5))), `${label} jump`).toEqual(first);
          }
        }
      }
    }
  });

  it("keeps numbers of two things moving in opposite directions", () => {
    const { follow } = startFollowing();
    const pair = (a: number, b: number) => [seen("Watch", boxAt(a, 0.5, 0.1)), seen("Watch", boxAt(b, 0.5, 0.1))];
    const first = ids(follow(pair(0.4, 0.6)));
    expect(ids(follow(pair(0.32, 0.68)))).toEqual(first);
    expect(ids(follow(pair(0.24, 0.76)))).toEqual(first);
  });

  it("stays under 5 milliseconds median across 50 calls with 20 tracks and 20 things", () => {
    const grid = (dx: number, dy: number) => Array.from({ length: 20 }, (_, i) => {
      const col = i % 5;
      const row = Math.floor(i / 5);
      return seen("Watch", boxAt(0.1 + col * 0.15 + dx, 0.15 + row * 0.18 + dy, 0.08));
    });
    const times: number[] = [];
    for (let i = 0; i < 50; i++) {
      const { follow } = startFollowing();
      follow(grid(0, 0));
      const start = performance.now();
      follow(grid(0.06, 0.02));
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)]!;
    expect(median).toBeLessThan(5);
  });

  it("drops an unseen toy box at once when any animal or paper covers at least 65% of it", () => {
    const nonPersonNever = kinds.filter((_, kind) => isNever(kind) && kind !== PERSON);
    expect(nonPersonNever.length).toBeGreaterThan(30);
    for (const name of nonPersonNever) {
      for (const size of [0.26, 0.6]) {
        const { follow } = startFollowing();
        expect(follow([seen("Stuffed Toy", boxAt(0.5, 0.5, 0.2), 0.9)])).toHaveLength(1);
        expect(follow([seen(name, boxAt(0.5, 0.5, size), 0.99)])).toEqual([]);
      }
    }
    // A thing next to the dog stays.
    const { follow: nextTo } = startFollowing();
    expect(nextTo([seen("Stuffed Toy", boxAt(0.2, 0.5, 0.2), 0.9)])).toHaveLength(1);
    expect(nextTo([seen("Dog", boxAt(0.7, 0.5, 0.26), 0.99)])).toHaveLength(1);
    // A phone in a person's hand stays even when covered by a bigger person box.
    const { follow: inHand } = startFollowing();
    expect(inHand([seen("Cell Phone", boxAt(0.5, 0.5, 0.2), 0.9)])).toHaveLength(1);
    expect(inHand([seen("Person", boxAt(0.5, 0.5, 0.6), 0.99)])).toHaveLength(1);
  });

  it("keeps one number and one box for a thing that was tapped before it had a box, also when it then moves a little", () => {
    for (const step of [0, 0.001, -0.001, 0.02, 0.08]) {
      const { follow, idOf } = startFollowing();
      const watch = (x: number) => seen("Watch", boxAt(x, 0.5, 0.1), 0.9);
      follow([]);
      const id = idOf(watch(0.5));
      expect(ids(follow([watch(0.5 + step)])), `step ${step}`).toEqual([id]);
      expect(ids(follow([watch(0.5)]))).toEqual([id]);
      expect(ids(follow([watch(0.5 + step)]))).toEqual([id]);
    }
  });

  it("gives two things that were tapped one after the other a number each, and keeps both", () => {
    const { follow, idOf } = startFollowing();
    const pair = (shift: number) => [seen("Watch", boxAt(0.3 + shift, 0.5, 0.1)), seen("Watch", boxAt(0.6 + shift, 0.5, 0.1))];
    follow([]);
    const numbers = pair(0).map((one) => idOf(one));
    expect(new Set(numbers).size).toBe(2);
    expect(ids(follow(pair(0.01)))).toEqual(numbers);
  });

  it("gives one thing one number in every tap on the same photo, and its neighbour another", () => {
    const { follow, idOf } = startFollowing();
    follow([]);
    const id = idOf(seen("Watch", boxAt(0.4, 0.5, 0.1), 0.9));
    expect(idOf(seen("Watch", boxAt(0.4, 0.5, 0.1), 0.89))).toBe(id);
    expect(idOf(seen("Watch", boxAt(0.41, 0.5, 0.11), 0.7))).toBe(id);
    const beside = idOf(seen("Watch", boxAt(0.5, 0.5, 0.1), 0.9));
    expect(beside).not.toBe(id);
    expect(idOf(seen("Watch", boxAt(0.5, 0.501, 0.1), 0.8))).toBe(beside);
  });

  it("stays fast in a crowded picture, and still follows what matters most", () => {
    const side = 17; // 289 things. The model has 300 rows
    const crowd = (step: number) => Array.from({ length: side * side }, (_, i) =>
      seen("Chair", boxAt(((i % side) + 0.5 + 0.02 * step * Math.sin(i)) / side, (Math.floor(i / side) + 0.5 + 0.02 * step * Math.cos(i)) / side, 0.8 / side), 0.95));
    const phone = (step: number) => seen("Cell Phone", boxAt(0.5 + 0.01 * step, 0.5, 0.2), 0.45);
    const { follow } = startFollowing();
    const start = performance.now();
    const phones = [0, 1, 2, 3].map((step) => follow([...crowd(step), phone(step)]).find(({ box }) => box.w > 0.15)?.id);
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(new Set(phones).size).toBe(1);
    expect(phones[0]).toBeDefined();
  });

  it("keeps the numbers of two things of one kind that cross, also when they stand exactly where the other was", () => {
    for (const sorted of [true, false]) { // the engine gives things that are equally sure from left to right
      const { follow } = startFollowing();
      const cups = (step: number) => [seen("Cup", boxAt(0.0625 + 0.125 * step, 0.5, 0.125)), seen("Cup", boxAt(0.9375 - 0.125 * step, 0.5, 0.125))];
      const at = (step: number, x: number) => follow(sorted ? cups(step).sort((a, b) => a.box.x - b.box.x) : cups(step)).sort((a, b) => Math.abs(a.box.x + a.box.w / 2 - x) - Math.abs(b.box.x + b.box.w / 2 - x))[0]!.id;
      const first = at(0, 0.0625);
      for (let step = 1; step < 7; step++) at(step, 0);
      expect(at(7, 0.9375)).toBe(first);
    }
  });

  it("gives a tap on the last picture the number the look just gave, also when two things of one kind are about to cross", () => {
    for (const steps of [3, 4, 5]) {
      const { follow, idOf } = startFollowing();
      const cups = (step: number) => [seen("Cup", boxAt(0.0625 + 0.125 * step, 0.5, 0.125)), seen("Cup", boxAt(0.9375 - 0.125 * step, 0.5, 0.125))];
      let things = follow(cups(0));
      for (let step = 1; step <= steps; step++) things = follow(cups(step));
      for (const cup of cups(steps)) {
        const near = [...things].sort((a, b) => Math.abs(middle(a.box).x - middle(cup.box).x) - Math.abs(middle(b.box).x - middle(cup.box).x))[0]!;
        expect(idOf(cup, cups(steps))).toBe(near.id);
      }
    }
  });

  it("keeps every number when a picture comes twice after the camera moved", () => {
    for (const pace of [0, 0.005, 0.01, 0.02]) {
      const { follow } = startFollowing();
      const row = (step: number) => [0.2, 0.32, 0.44, 0.56].map((x) => seen("Cup", boxAt(x + pace * step, 0.5, 0.1)));
      for (const step of [0, 1, 2]) follow(row(step));
      const before = follow(row(3));
      const again = follow(row(3));
      expect(ids(again)).toEqual(ids(before));
      again.forEach(({ box }, i) => expect(Math.abs(box.x - before[i]!.box.x)).toBeLessThan(0.06));
    }
  });

  it("keeps a hidden pet track hidden through following empty pictures", () => {
    const { follow } = startFollowing();
    const place = boxAt(0.5, 0.5, 0.2);
    const numbers = [
      [seen("Stuffed Toy", place)],
      [seen("Dog", place)],
      [],
      [],
      [],
    ].map((picture) => ids(follow(picture)));
    expect(numbers).toEqual([[1], [], [], [], []]);
  });

  it("keeps the numbers of two watches when one moves to where the other stopped", () => {
    const { follow } = startFollowing();
    const pair = (a: number, b: number) => [seen("Watch", boxAt(a, 0.5, 0.1)), seen("Watch", boxAt(b, 0.5, 0.1))];
    const byX = (things: { id: number; box: { x: number } }[]) => [...things].sort((a, b) => a.box.x - b.box.x).map(({ id }) => id);
    expect(byX(follow(pair(0.2, 0.5)))).toEqual([1, 2]);
    expect(byX(follow(pair(0.3, 0.5)))).toEqual([1, 2]);
    expect(byX(follow(pair(0.4, 0.5)))).toEqual([1, 2]);
    expect(byX(follow(pair(0.4, 0.501)))).toEqual([1, 2]);
  });

  it("keeps the numbers of a moving row when one is missed and the others stand where their neighbours were", () => {
    const { follow } = startFollowing();
    const row = (xs: number[]) => ids(follow(xs.map((x) => seen("Watch", boxAt(x, 0.5, 0.14)))));
    const [id1, id2, id3] = row([0.1, 0.25, 0.4]);
    expect(row([0.24, 0.39, 0.54])).toEqual([id1, id2, id3]);
    // A stop with the first watch absent and a step with the last absent fit equally well.
    const ownOrNew = (actual: number[], expected: (number | undefined)[]) => {
      expect(actual).toHaveLength(expected.length);
      expect(new Set(actual).size).toBe(actual.length);
      actual.forEach((id, i) => expect(id === expected[i] || id > 3).toBe(true));
    };
    ownOrNew(row([0.39, 0.54]).slice(0, 2), [id1, id2]);
    ownOrNew(row([0.54, 0.69, 0.84]), [id1, id2, id3]);
  });

  it("keeps all three numbers when a row moves by 60% of its spacing and one is missed", () => {
    const { follow } = startFollowing();
    const row = (xs: number[]) => follow(xs.map(x => seen("Watch", boxAt(x, 0.5, 0.14))));
    const first = ids(row([0.1, 0.25, 0.4]));
    expect(ids(row([0.19, 0.34, 0.49]))).toEqual(first);
    expect(ids(row([0.28, 0.43])).slice(0, 2)).toEqual(first.slice(0, 2));
    expect(ids(row([0.37, 0.52, 0.67]))).toEqual(first);
  });

  it("does not guess between staying and a one-width jump, even on a faint look", () => {
    const { follow, isOneOf, idOf } = startFollowing();
    const watches = [0.25, 0.375].map(x => seen("Watch", boxAt(x, 0.5, 0.125)));
    expect(ids(follow(watches))).toEqual([1, 2]);
    const one = seen("Watch", boxAt(0.375, 0.5, 0.125), 0.35);
    expect(isOneOf(new Set([1, 2]), one, [one])).toBe(false);
    expect(ids(follow([one]))).toEqual([3]);
    expect(idOf(one, [one])).toBe(3);
  });

  it("forgets a track made by a tap after more than GAP empty looks", () => {
    const { follow, idOf } = startFollowing();
    const watch = seen("Watch", boxAt(0.5, 0.5, 0.1));
    const tapped = idOf(watch);
    for (let i = 0; i < 4; i++) expect(follow([])).toEqual([]);
    const [later] = follow([watch]);
    expect(later!.id).not.toBe(tapped);
  });
});

describe("no unique shift for a partially visible row", () => {
  function watchRow() {
    const { follow, idOf } = startFollowing();
    return (xs: number[]) => {
      const frame = xs.map(x => seen("Watch", boxAt(x, 0.5, 0.08)));
      const outlines = follow(frame);
      const numbers = frame.map(one => idOf(one, frame));
      expect(ids(outlines)).toEqual(numbers);
      return numbers;
    };
  }

  it("retires both numbers when the left watch drifts .0026 on stopping", () => {
    const row = watchRow();
    expect(row([0.45, 0.56])).toEqual([1, 2]);
    expect(row([0.39, 0.50])).toEqual([1, 2]);
    expect(row([0.33, 0.44])).toEqual([1, 2]);
    expect(row([0.3274])).toEqual([3]);
  });

  it("retires both numbers when the right watch slows from .08 to .02", () => {
    const row = watchRow();
    expect(row([0.30, 0.41])).toEqual([1, 2]);
    expect(row([0.38, 0.49])).toEqual([1, 2]);
    expect(row([0.46, 0.57])).toEqual([1, 2]);
    expect(row([0.59])).toEqual([3]);
  });

  it("retires the replacement too when either watch could have resumed after a pause", () => {
    const row = watchRow();
    expect(row([0.62, 0.704])).toEqual([1, 2]);
    expect(row([0.54, 0.624])).toEqual([1, 2]);
    expect(row([0.46, 0.544])).toEqual([1, 2]);
    expect(row([0.46])).toEqual([3]);
    expect(row([0.38, 0.464])).toEqual([4, 5]);
  });

  it("does not treat a .001 wobble during the pause as a new speed", () => {
    const row = watchRow();
    expect(row([0.62, 0.704])).toEqual([1, 2]);
    expect(row([0.54, 0.624])).toEqual([1, 2]);
    expect(row([0.46, 0.544])).toEqual([1, 2]);
    expect(row([0.461])).toEqual([3]);
    expect(row([0.38, 0.464])).toEqual([4, 5]);
  });

  it("checks the other slot even when the next partial picture looks identical", () => {
    const row = watchRow();
    expect(row([0.62, 0.704])).toEqual([1, 2]);
    expect(row([0.536, 0.62])).toEqual([1, 2]);
    expect(row([0.452, 0.536])).toEqual([1, 2]);
    expect(row([0.452])).toEqual([3]);
    // Either the left one stayed or the right one stepped into its place.
    expect(row([0.452])).toEqual([4]);
    expect(row([0.368, 0.452])).toEqual([5, 6]);
  });

  it("forgets a missing number after three misses even when its slot is still known", () => {
    const { follow, idOf } = startFollowing();
    const row = (xs: number[]) => {
      const frame = xs.map(x => seen("Watch", boxAt(x, 0.5, 0.08)));
      follow(frame);
      return frame.map(one => idOf(one, frame));
    };
    expect(row([0.2, 0.32])).toEqual([1, 2]);
    expect(row([0.25, 0.369])).toEqual([1, 2]);
    for (const x of [0.3, 0.3, 0.35, 0.35]) expect(row([x])).toEqual([1]);
    expect(row([0.4, 0.52])).toEqual([1, 3]);
    expect(row([0.4, 0.52])).toEqual([1, 3]);
  });

  it("agrees before and after a tap when a noisy partial row is reversed", () => {
    for (const reverse of [false, true]) {
      const { follow, idOf } = startFollowing();
      const watches = (xs: number[]) => xs.map(x => seen("Watch", boxAt(x, 0.5, 0.08)));
      for (const x of [0.12, 0.20, 0.28]) {
        expect(ids(follow(watches([x, x + 0.11, x + 0.22, 0.89])))).toEqual([1, 2, 3, 4]);
      }
      // Either end can be missing. The independent shifts from the two
      // survivors differ by .004, but their error intervals overlap.
      const frame = watches([0.408, 0.522, 0.89]);
      if (reverse) frame.reverse();
      const taps = () => frame.map(one => idOf(one, frame));
      const before = taps();
      const shown = follow(frame);
      expect(taps()).toEqual(before);
      expect([...before].sort()).toEqual([4, 5, 6]);
      expect(ids(shown).sort()).toEqual([4, 5, 6]);
      expect(idOf(frame[reverse ? 0 : 2]!, frame)).toBe(4);
    }
  });
});

describe("a phone changing direction over a stationary row (S2.2)", () => {
  function watches(width: number) {
    const { follow, idOf } = startFollowing();
    return (xs: number[], expected: number[], ys: number[] = []) => {
      const frame = xs.map((x, i) => seen("Watch", boxAt(x, ys[i] ?? 0.5, width)));
      const outlines = follow(frame);
      expect(frame.map(({ box }) => outlines.find(o => Math.abs(o.box.x - box.x) < 0.005)?.id)).toEqual(expected);
      expect(frame.map(one => idOf(one, frame))).toEqual(expected);
    };
  }

  it("moves both missing positions with the only watch seen after a shaky pause", () => {
    const look = watches(0.071);
    const all = [1, 2, 3];
    look([0.1328, 0.2588, 0.3818], all, [0.5014, 0.4857, 0.4990]);
    look([0.1765, 0.3002, 0.4260], all, [0.5015, 0.4850, 0.4999]);
    look([0.2152, 0.3402, 0.4640], all, [0.4984, 0.4840, 0.4982]);
    look([0.2156, 0.3376, 0.4645], all, [0.5018, 0.4903, 0.5042]);
    look([0.2481], [1], [0.5004]);
    look([0.2822], [1], [0.5004]);
    look([0.3250], [1], [0.4990]);
    look([0.3600, 0.4846, 0.6063], all, [0.4956, 0.4853, 0.4978]);
  });

  it("remembers the turn when the middle watches return and an end leaves", () => {
    const look = watches(0.089);
    const all = [1, 2, 3, 4];
    look([0.0997, 0.2191, 0.3390, 0.4596], all);
    look([0.1291, 0.2485, 0.3665, 0.4866], all);
    look([0.1546, 0.2763, 0.3940, 0.5166], all);
    look([0.1286, 0.4890], [1, 4]);
    look([0.0999, 0.4619], [1, 4]);
    look([0.0739, 0.4311], [1, 4]);
    look([0.0459, 0.1649, 0.2869, 0.4046], all);
    look([0.1389, 0.2557, 0.3758], [2, 3, 4]);
  });
});
