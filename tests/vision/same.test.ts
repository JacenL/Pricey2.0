import { describe, expect, it, vi } from "vitest";
import { openEyes, type Models } from "@/vision/eyes";
import { GAP, startFollowing } from "@/vision/follow";
import { alike, categoryOf, isBig, isNever, isPortable, kinds } from "@/vision/kinds";
import { ABOUT, around, clip, cover, decide, FAINT, holds, KNOWN, middle, ONE, onPixels, overlap, readRows, SEEN, settle, SHOW, WHOLE, type Box, type Point, type Row } from "@/vision/things";
import { boxAt, kindOf, row, seen, type KindName } from "./helpers";

/**
 * Pictures that are changed in a way that must not matter. The two answers are compared, so these rules need no
 * list of what is right for each picture, and find the rare picture nobody thought of.
 */
// Thousands of pictures for each rule, on machines of any speed. These rules say what is right, not how fast it is.
vi.setConfig({ testTimeout: 30_000 });

type Picture = { width: number; height: number; part?: Box };
const camera: Picture = { width: 1280, height: 720 };
/** Half of each side is looked at closer, so places in fractions of 64 stay exact and many things are equally near. */
const square: Picture = { width: 1024, height: 1024 };

type Scene = { whole: Row[]; closer: Row[]; at: Point; picture: Picture };
/** `closer` has places in the closer look at `at` that has the usual size. In a larger one everything stays where it stands. */
const eyesOn = (scene: { whole: Row[]; closer: Row[]; at?: Point; picture?: Picture }) => {
  const placed = (part: Box): Row[] => {
    if (!scene.at || !scene.picture) return scene.closer;
    const usual = lookOf({ at: scene.at, picture: scene.picture });
    if (usual.w === part.w && usual.h === part.h) return scene.closer;
    return scene.closer.map((one) => { const { x, y, w, h } = placeOf(one); return moveRow(one, { x: (usual.x + x * usual.w - part.x) / part.w, y: (usual.y + y * usual.h - part.y) / part.h, w: (w * usual.w) / part.w, h: (h * usual.h) / part.h }); });
  };
  const models: Models<Picture> = {
    find: async (_, part) => (part.w === 1 && part.h === 1 ? scene.whole : placed(part)),
    print: async () => [1],
    cut: async (picture, part) => ({ ...picture, part }),
  };
  return openEyes(models);
};
type Answer = { result: string; box?: Box };
async function tap({ whole, closer, at, picture }: Scene): Promise<Answer> {
  const answer = await eyesOn({ whole, closer, at, picture }).tap(picture, at);
  return "thing" in answer ? { result: answer.result, box: answer.thing.box } : { result: answer.result };
}
const boxesOf = async ({ whole, picture }: Scene) => (await eyesOn({ whole, closer: [] }).look(picture)).map(({ box, category }) => ({ result: `${category}`, box }));

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const sameBox = (a?: Box, b?: Box) => a === b || (!!a && !!b && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h));
const same = (a: Answer, b: Answer) => a.result === b.result && sameBox(a.box, b.box);
const sameSet = (a: Answer[], b: Answer[]) => a.length === b.length && a.every((one) => b.some((other) => same(one, other)));

/** Deterministic random numbers (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const between = (low: number, high: number) => low + next() * (high - low);
  const whole = (low: number, high: number) => Math.floor(between(low, high + 1));
  const one = <T,>(of: readonly T[]) => of[Math.floor(next() * of.length)]!;
  const chance = (share: number) => next() < share;
  const shuffled = <T,>(items: readonly T[]) => items.map((item) => ({ item, place: next() })).sort((a, b) => a.place - b.place).map(({ item }) => item);
  return { between, whole, one, chance, shuffled };
}
type Random = ReturnType<typeof randomFrom>;

const some: KindName[] = ["Person", "Cat", "Dog", "Notepaper", "Watch", "Cell Phone", "Tablet", "Laptop", "Cup", "Bottle", "Book", "Umbrella", "Car", "Traffic Sign", "Desk", "Bed", "Chair", "Refrigerator", "Trash bin Can"];
const bigKinds = kinds.filter((_, kind) => isBig(kind));
const neverKinds = kinds.filter((_, kind) => isNever(kind));
/** Mostly the kinds that matter for a rule, and sometimes any of the 366. */
const anyKind = (random: Random): KindName => (random.chance(0.8) ? random.one(some) : random.one(kinds));
const thingKind = (random: Random): KindName => { for (;;) { const name = anyKind(random); if (!isNever(kindOf(name))) return name; } };

const placeOf = ({ box: [, x, y, w, h] }: Row): Box => boxAt(x, y, w, h);
const kindOfRow = ({ thing, never }: Row) => (never.score >= thing.score ? never : thing).kind;
const sureOf = ({ box: [score] }: Row) => 1 / (1 + Math.exp(-score));
const lookOf = ({ at, picture }: Pick<Scene, "at" | "picture">) => onPixels(around(at, picture.width, picture.height), picture);
const moveRow = (one: Row, { x, y, w, h }: Box): Row => ({ ...one, box: [one.box[0], x + w / 2, y + h / 2, w, h] });
/** What the closer look has of a row of the whole picture, or nothing when it is outside. */
function inLook(one: Row, look: Box): Row[] {
  const { x, y, w, h } = placeOf(one);
  const box = clip({ x: (x - look.x) / look.w, y: (y - look.y) / look.h, w: w / look.w, h: h / look.h });
  return box.w > 0 && box.h > 0 ? [moveRow(one, box)] : [];
}
/** The finger's slack: 0.05 of the closer look. */
const reached = (box: Box, at: Point, look: Box) => holds({ x: box.x - 0.05 * look.w, y: box.y - 0.05 * look.h, w: box.w + 0.1 * look.w, h: box.h + 0.1 * look.h }, at);
const fits = ({ x, y, w, h }: Box) => x >= 0 && y >= 0 && x + w <= 1 && y + h <= 1;
const insideLook = (box: Box, look: Box) => box.x > look.x + 0.02 * look.w && box.y > look.y + 0.02 * look.h && box.x + box.w < look.x + 0.98 * look.w && box.y + box.h < look.y + 0.98 * look.h;

/** Both looks have their own rows, also some that do not go together, as with a real model. */
function looseScene(random: Random): Scene {
  const exact = random.chance(0.4);
  const picture = exact ? square : random.chance(0.8) ? camera : { width: 3000, height: 4000 };
  const at = exact ? { x: random.whole(20, 44) / 64, y: random.whole(20, 44) / 64 } : { x: random.between(0.02, 0.98), y: random.between(0.02, 0.98) };
  const look = lookOf({ at, picture });
  const rows = (spot: Point) => Array.from({ length: random.whole(0, 5) }, () => {
    const size = () => (exact ? random.whole(4, 40) / 64 : random.between(0.05, 0.85));
    const [w, h] = [size(), random.chance(0.5) ? size() : 0];
    // Most are at or near the finger, for otherwise nothing ever happens.
    const off = (by: number) => (exact ? random.whole(-16, 16) / 64 : random.between(-0.6, 0.6) * by);
    const box = clip(boxAt(spot.x + off(w), spot.y + off(h || w), w, h || w));
    // The second guess of a row is always the best person, animal or paper, or the best other thing.
    const name = anyKind(random);
    const other = isNever(kindOf(name)) ? thingKind(random) : random.one(["Person", "Cat", "Dog", "Notepaper"] as const);
    return row(name, box, random.between(FAINT, 0.98), random.chance(0.3) ? [other, random.between(0.02, 0.6)] : undefined);
  }).filter((one) => one.box[3] > 0 && one.box[4] > 0);
  return { whole: rows(at), closer: rows({ x: (at.x - look.x) / look.w, y: (at.y - look.y) / look.h }), at, picture };
}

/** Things that really stand around the finger, all inside the closer look, given as places in the whole picture. */
function realThings(random: Random, least = SEEN, kind = thingKind) {
  const exact = random.chance(0.4);
  const picture = exact ? square : camera;
  const at = exact ? { x: random.whole(24, 40) / 64, y: random.whole(24, 40) / 64 } : { x: random.between(0.1, 0.9), y: random.between(0.1, 0.9) };
  const look = lookOf({ at, picture });
  const things: Row[] = [];
  const wanted = random.whole(1, 3);
  for (let tries = 0; things.length < wanted && tries < 50; tries++) {
    const size = () => (exact ? random.whole(4, 20) / 64 : random.between(0.08, 0.7) * look.w);
    const [w, h] = [size(), (random.chance(0.5) ? size() : 0)];
    const box = exact
      ? boxAt(at.x + random.whole(-14, 14) / 64, at.y + random.whole(-14, 14) / 64, w, h || w)
      : boxAt(at.x + random.between(-0.65, 0.65) * w, at.y + random.between(-0.65, 0.65) * (h || w) * (look.h / look.w), w, (h || w) * (look.h / look.w));
    if (fits(box) && insideLook(box, look)) things.push(row(kind(random), box, random.between(least, 0.98)));
  }
  return { things, at, picture, look };
}

function show({ whole, closer, at }: Scene) {
  const second = ({ thing, never }: Row) => { const other = never.score >= thing.score ? thing : never; return other.score < -8 ? "" : `(or ${kinds[other.kind]} ${(1 / (1 + Math.exp(-other.score))).toFixed(2)}) `; };
  const rows = (all: Row[]) => all.map((one) => `${kinds[kindOfRow(one)]} ${sureOf(one).toFixed(2)} ${second(one)}${Object.values(placeOf(one)).map((n) => n.toFixed(3)).join("/")}`).join(", ");
  return `at ${at.x.toFixed(3)}/${at.y.toFixed(3)} whole [${rows(whole)}] closer [${rows(closer)}]`;
}
const told = ({ result, box }: Answer) => (box ? `${result} ${Object.values(box).map((n) => n.toFixed(3)).join("/")}` : result);

const SCENES = 4000;
/** `check` gives undefined for a picture that says nothing about the rule, "" when the rule holds, and else what is wrong. */
async function always(seed: number, check: (random: Random) => Promise<string | undefined>) {
  const random = randomFrom(seed + Number(process.env.VISION_SEED_OFFSET ?? 0));
  const faults: string[] = [];
  let checked = 0;
  for (let tries = 0; checked < SCENES && tries < SCENES * 20; tries++) {
    const fault = await check(random);
    if (fault === undefined) continue;
    checked += 1;
    if (fault) faults.push(fault);
  }
  expect(checked).toBe(SCENES);
  if (faults.length) console.log(`${faults.length} of ${checked} pictures:\n${faults.slice(0, 6).join("\n")}`);
  expect(faults.length).toBe(0);
}

describe("a tap between two small things (S2.3)", () => {
  const at = { x: 0.5, y: 0.5 };
  const cups = [row("Cup", boxAt(0.38, 0.5, 0.2)), row("Cup", boxAt(0.62, 0.5, 0.2))];
  it.each([
    ["nothing", []],
    ["a chair of 90 percent", [row("Chair", boxAt(0.5, 0.5, 0.96))]],
    ["a chair of 35 percent, which has no box", [row("Chair", boxAt(0.5, 0.5, 0.96), 0.35)]],
  ] as const)("asks to move closer with %s behind them", async (_, behind) => {
    expect(await tap({ whole: [...behind], closer: cups, at, picture: camera })).toEqual({ result: "closer" });
    expect(await tap({ whole: [...behind], closer: [...behind, ...cups], at, picture: camera })).toEqual({ result: "closer" });
  });
  it("takes the only one the finger reaches, with and without a chair behind it", async () => {
    const alone = await tap({ whole: [], closer: cups.slice(0, 1), at, picture: camera });
    expect(alone.result).toBe("item");
    expect(await tap({ whole: [row("Chair", boxAt(0.5, 0.5, 0.96))], closer: cups.slice(0, 1), at, picture: camera })).toEqual(alone);
  });
});

describe("two answers in almost one place", () => {
  const at = { x: 0.5, y: 0.5 };
  const place = boxAt(0.5, 0.5, 0.2);
  const phone = row("Cell Phone", place);
  it("have no known kind when they say different ones and are about as sure (S2.3)", async () => {
    for (const whole of [[phone, row("Poker Card", place)], [row("Poker Card", place, 0.8), phone], [phone, row("Tablet", boxAt(0.51, 0.5, 0.2), 0.7)]]) {
      expect((await tap({ whole, closer: [], at, picture: camera })).result).toBe("ask");
      expect(await eyesOn({ whole, closer: [] }).look(camera)).toMatchObject([{ category: null }]);
      expect((await tap({ whole: [], closer: whole, at, picture: camera })).result).toBe("ask");
    }
    // Nor when the model says both in one answer, as it mostly does.
    const both: Row = { ...phone, rival: { kind: kindOf("Poker Card"), score: phone.thing.score } };
    expect((await tap({ whole: [both], closer: [], at, picture: camera })).result).toBe("ask");
    // Nor when the two looks disagree. The whole picture is too unsure here to settle it alone.
    expect((await tap({ whole: [row("Poker Card", place, 0.39)], closer: inLook(row("Cell Phone", place, 0.55), lookOf({ at, picture: camera })), at, picture: camera })).result).toBe("ask");
  });
  it("still are a phone when only a faint guess says something else", async () => {
    const whole = [phone, row("Poker Card", place, 0.4)];
    expect((await tap({ whole, closer: [], at, picture: camera })).result).toBe("item");
    expect(await eyesOn({ whole, closer: [] }).look(camera)).toMatchObject([{ category: "phone" }]);
  });
  it("are two cups when they stand a little apart, and one cup in one box when it is seen twice", async () => {
    const cups = (apart: number) => [row("Cup", boxAt(0.5 - apart / 2, 0.5, 0.2)), row("Cup", boxAt(0.5 + apart / 2, 0.5, 0.2))];
    expect(await tap({ whole: cups(0.06), closer: [], at, picture: camera })).toEqual({ result: "closer" });
    for (const apart of [0, 0.01, 0.03]) expect((await tap({ whole: cups(apart), closer: [], at, picture: camera })).result).toBe("item");
    // Clearly in one of the two, it is that one, also when the other one has the box.
    const right = await tap({ whole: cups(0.06), closer: [], at: { x: 0.61, y: 0.5 }, picture: camera });
    expect(right.result).toBe("item");
    expect(right.box!.x).toBeCloseTo(0.43);
  });
  it("keep their numbers when two cups cross slowly, with one box while they are in one place", async () => {
    const scene = { whole: [] as Row[], closer: [] };
    const eyes = eyesOn(scene);
    const numbers: number[][] = [];
    for (let i = -6; i <= 6; i++) {
      scene.whole = [row("Cup", boxAt(0.5 + 0.015 * i, 0.5, 0.2), 0.95), row("Cup", boxAt(0.5 - 0.015 * i, 0.5, 0.2), 0.9)];
      numbers.push((await eyes.look(camera)).sort((a, b) => a.box.x - b.box.x).map(({ id }) => id));
    }
    expect(numbers[0]).toEqual([1, 2]);
    expect(numbers[6]).toHaveLength(1);
    expect(numbers.at(-1)).toEqual([2, 1]);
    expect(new Set(numbers.flat()).size).toBe(2);
  });
});

describe("two watches that lie beside each other", () => {
  const watch = (x: number) => row("Watch", boxAt(x, 0.5, 0.1));
  /** The first look sees `whole`, the second nothing. Then only closer looks find what is tapped. */
  async function numbers(whole: Row[], tapped: number[]) {
    const scene = { whole, closer: [] as Row[] };
    const eyes = eyesOn(scene);
    const shown = (await eyes.look(camera)).map(({ id }) => id);
    scene.whole = [];
    await eyes.look(camera);
    const given: number[] = [];
    for (const x of tapped) {
      const at = { x, y: 0.5 };
      scene.closer = inLook(watch(x), lookOf({ at, picture: camera }));
      const answer = await eyes.tap(camera, at);
      given.push("thing" in answer ? answer.thing.id : 0);
    }
    return { shown, given };
  }
  it("keep their own numbers after an empty look, whichever is tapped first (S2.2)", async () => {
    expect(await numbers([watch(0.4)], [0.51, 0.4])).toEqual({ shown: [1], given: [2, 1] });
    expect(await numbers([watch(0.4)], [0.4, 0.51])).toEqual({ shown: [1], given: [1, 2] });
  });
  it("are still known when they moved a little since the last look", async () => {
    for (const by of [-0.045, 0.02, 0.045]) expect(await numbers([watch(0.4)], [0.4 + by])).toEqual({ shown: [1], given: [1] });
    expect(await numbers([watch(0.4), watch(0.51)], [0.555, 0.445])).toEqual({ shown: [1, 2], given: [2, 1] });
  });
});

describe("a cat and a paper that are about to be seen", () => {
  it("keep a cup between them from being sent, also when somebody still fainter is there", async () => {
    const part = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });
    const at = { x: 31 / 64, y: 36 / 64 };
    const closer = [row("Cup", part(0.4, 0.36, 0.36, 0.53), 0.65)];
    const whole = (paper: number) => [row("Notepaper", part(0.336, 0.07, 0.484, 0.547), paper), row("Cat", part(0.414, 0.508, 0.547, 0.492), 0.32), row("Person", part(0.125, 0.531, 0.563, 0.406), 0.26)];
    for (const paper of [0.29, 0.31]) expect((await tap({ whole: whole(paper), closer, at, picture: square })).result).not.toBe("item");
  });
});

describe("somebody very faint under the finger, just beside a chair", () => {
  it("asks to move closer, also when a larger chair is behind everything", async () => {
    const at = { x: 0.845, y: 0.525 };
    const closer = [row("Dog", { x: 0.461, y: 0.096, w: 0.15, h: 0.572 }, 0.22), row("Chair", { x: 0.543, y: 0.202, w: 0.292, h: 0.292 }, 0.77)];
    const large = row("Chair", boxAt(0.5, 0.5, 0.995), 0.71);
    expect(await tap({ whole: [], closer, at, picture: camera })).toEqual({ result: "closer" });
    expect(await tap({ whole: [large], closer: [...closer, row("Chair", WHOLE, 0.71)], at, picture: camera })).toEqual({ result: "closer" });
  });
});

describe("something only the closer look finds", () => {
  const at = { x: 0.5, y: 0.5 };
  it("may be the collar of a dog, which can be tapped as well as what a person wears (S2.6)", async () => {
    const dog = row("Dog", boxAt(0.5, 0.5, 0.6));
    expect((await tap({ whole: [dog], closer: [row("Belt", boxAt(0.5, 0.5, 0.3))], at, picture: camera })).result).toBe("item");
    expect(await tap({ whole: [dog], closer: [], at, picture: camera })).toEqual({ result: "nothing" });
    expect(await tap({ whole: [dog], closer: [row("Belt", boxAt(0.5, 0.5, 0.3), 0.45)], at, picture: camera })).toEqual({ result: "nothing" });
  });
  it("may be a chair before a refrigerator, and never sends the refrigerator then", async () => {
    const fridge = row("Refrigerator", boxAt(0.5, 0.5, 0.96));
    const answer = await tap({ whole: [fridge], closer: [row("Chair", boxAt(0.5, 0.5, 0.4))], at, picture: camera });
    expect(answer.result).toBe("item");
    expect(answer.box!.h).toBeCloseTo(0.2);
    // Cut off, it may be anything. Another name for the refrigerator itself is no other thing.
    expect(await tap({ whole: [fridge], closer: [row("Chair", { x: 0, y: 0.3, w: 0.6, h: 0.4 })], at, picture: camera })).toEqual({ result: "closer" });
    expect((await tap({ whole: [fridge], closer: [row("Oven", boxAt(0.5, 0.5, 1))], at, picture: camera })).box!.w).toBeCloseTo(0.96);
  });
});

describe("a tapped thing that has no box yet", () => {
  it.each([0, 1, 2, 3])("keeps its number through %i empty looks, also when the picture came twice", (empty) => {
    for (const again of [0, 1, 2]) {
      const { follow, idOf } = startFollowing();
      const watch = (sure: number) => [seen("Watch", boxAt(0.5, 0.5, 0.2), sure)];
      follow(watch(0.35));
      const id = idOf(watch(0.35)[0]!, watch(0.35));
      for (let i = 0; i < again; i++) follow(watch(0.35));
      for (let i = 0; i < empty; i++) follow([]);
      expect(follow(watch(0.9)).map((thing) => thing.id), `${again} times again`).toEqual([id]);
    }
  });
});

describe("a picture that is changed in a way that does not matter", () => {
  it.each([["left to right", "x"], ["top to bottom", "y"]] as const)("mirrored %s, gives the mirrored answer", async (_, side) => {
    const turnBox = (box: Box): Box => (side === "x" ? { ...box, x: 1 - box.x - box.w } : { ...box, y: 1 - box.y - box.h });
    const turn = (rows: Row[]) => rows.map((one) => moveRow(one, turnBox(placeOf(one))));
    const turned = (answer: Answer): Answer => (answer.box ? { ...answer, box: turnBox(answer.box) } : answer);
    await always(side === "x" ? 1 : 2, async (random) => {
      const scene = looseScene(random);
      const mirrored = { ...scene, whole: turn(scene.whole), closer: turn(scene.closer), at: side === "x" ? { ...scene.at, x: 1 - scene.at.x } : { ...scene.at, y: 1 - scene.at.y } };
      const [one, other] = [turned(await tap(scene)), await tap(mirrored)];
      if (!same(one, other)) return `${show(scene)}: ${told(one)}, mirrored ${told(other)}`;
      return sameSet((await boxesOf(scene)).map(turned), await boxesOf(mirrored)) ? "" : `${show(scene)}: other boxes`;
    });
  });

  it("with the model's rows in another order, gives the same answer", async () => {
    await always(3, async (random) => {
      const scene = looseScene(random);
      const mixed = { ...scene, whole: random.shuffled(scene.whole), closer: random.shuffled(scene.closer) };
      const [one, other] = [await tap(scene), await tap(mixed)];
      if (!same(one, other)) return `${show(scene)}: ${told(one)}, in another order ${told(other)}`;
      return sameSet(await boxesOf(scene), await boxesOf(mixed)) ? "" : `${show(scene)}: other boxes`;
    });
  });

  it("with second guesses and one thing reported twice, gives the same answer in every order", async () => {
    await always(16, async (random) => {
      const loose = looseScene(random);
      const guessed = (rows: Row[]) => rows.flatMap((one) => {
        const again = () => {
          const name = thingKind(random);
          const other = one.thing.score > one.never.score && random.chance(0.6) && categoryOf(kindOf(name)) !== categoryOf(one.thing.kind);
          return other ? { ...one, rival: { kind: kindOf(name), score: one.thing.score - random.between(0, 1.2) } } : one;
        };
        if (random.chance(0.6)) return [again()];
        const nudged = random.chance(0.5) ? placeOf(one) : clip(boxAt(middle(placeOf(one)).x + random.between(-0.02, 0.02), middle(placeOf(one)).y, one.box[3], one.box[4]));
        return [again(), moveRow(again(), nudged)];
      });
      const scene = { ...loose, whole: guessed(loose.whole), closer: guessed(loose.closer) };
      const mixed = { ...scene, whole: random.shuffled(scene.whole), closer: random.shuffled(scene.closer) };
      const [one, other] = [await tap(scene), await tap(mixed)];
      if (!same(one, other)) return `${show(scene)}: ${told(one)}, in another order ${told(other)}`;
      return sameSet(await boxesOf(scene), await boxesOf(mixed)) ? "" : `${show(scene)}: other boxes`;
    });
  });

  it("with another thing far from the finger that touches nothing, gives the same answer", async () => {
    await always(4, async (random) => {
      const scene = looseScene(random);
      const look = lookOf(scene);
      const spot = { x: (scene.at.x - look.x) / look.w, y: (scene.at.y - look.y) / look.h };
      const beside = (rows: Row[], finger: Point) => {
        for (let tries = 0; tries < 30; tries++) {
          const box = boxAt(random.between(0, 1), random.between(0, 1), random.between(0.03, 0.3), random.between(0.03, 0.3));
          if (fits(box) && !holds({ x: box.x - 0.1, y: box.y - 0.1, w: box.w + 0.2, h: box.h + 0.2 }, finger) && rows.every((one) => cover(placeOf(one), box) === 0)) return [...rows, row(anyKind(random), box, random.between(FAINT, 0.98))];
        }
        return undefined;
      };
      const [whole, closer] = [beside(scene.whole, scene.at), beside(scene.closer, spot)];
      if (!whole && !closer) return undefined;
      const more = { ...scene, whole: whole ?? scene.whole, closer: closer ?? scene.closer };
      const [one, other] = [await tap(scene), await tap(more)];
      return same(one, other) ? "" : `${show(more)}: ${told(other)}, without the last one ${told(one)}`;
    });
  });

  it("with something big behind everything, never gives another small thing, and still asks to move closer between two", async () => {
    await always(5, async (random) => {
      const { things, at, picture, look } = realThings(random, random.chance(0.3) ? FAINT : SEEN, random.chance(0.2) ? anyKind : thingKind);
      if (!things.length) return undefined;
      const close = things.flatMap((one) => inLook(one, look));
      const inWhole = random.chance(0.4);
      const before: Scene = { whole: inWhole ? things : [], closer: !inWhole || random.chance(0.5) ? close : [], at, picture };
      const big = row(random.one(bigKinds), clip(boxAt(0.5, 0.5, random.between(0.95, 1))), random.between(SEEN, 0.98));
      const after = { ...before, whole: [...before.whole, big], closer: random.chance(0.5) ? [...before.closer, ...inLook(big, look)] : before.closer };
      const [one, other] = [await tap(before), await tap(after)];
      const small = (answer: Answer) => things.find((thing) => sameBox(answer.box, placeOf(thing)) && !isBig(kindOfRow(thing)));
      const wrong = `${show(after)}: ${told(other)}, without the big one ${told(one)}`;
      // Something big of the same kind may be a part of the one behind it. Then nobody can tell, and nothing is sent.
      const part = things.some((thing) => isBig(kindOfRow(thing)) && alike(kindOfRow(thing), kindOfRow(big)));
      if (small(one)) return same(one, other) || (part && other.result === "closer") ? "" : wrong;
      if (small(other)) return wrong;
      if (one.result !== "closer") return "";
      const between = things.filter((thing) => sureOf(thing) >= SEEN && !isBig(kindOfRow(thing)) && !isNever(kindOfRow(thing)) && reached(placeOf(thing), at, look)).length > 1;
      // One faint small thing on something big has always led to a question about the big one, but never sends it without asking.
      return other.result === "closer" || (!between && other.result === "ask") ? "" : wrong;
    });
  });

  it("with a person behind a thing that is clearly held, gives the same thing", async () => {
    await always(6, async (random) => {
      const { things, at, picture, look } = realThings(random);
      if (!things.length) return undefined;
      const close = things.flatMap((one) => inLook(one, look));
      const inWhole = random.chance(0.5);
      const before: Scene = { whole: inWhole ? things : [], closer: !inWhole || random.chance(0.5) ? close : [], at, picture };
      const one = await tap(before);
      const reachable = things.filter((thing) => holds(placeOf(thing), at));
      const held = one.result === "closer" ? reachable : reachable.filter((thing) => sameBox(one.box, placeOf(thing)));
      // Two answers in one place are one thing.
      if (!held.length || settle(things).length < things.length || held.some((thing) => !isPortable(kindOfRow(thing)) || sureOf(thing) < KNOWN)) return undefined;
      const person = row("Person", clip(boxAt(at.x, at.y, random.between(0.6, 1.4))), random.between(SEEN, 0.98));
      const where = random.whole(0, 2);
      const seenClose = where > 0 && before.closer.length > 0;
      const after = { ...before, whole: where < 2 || !seenClose ? [...before.whole, person] : before.whole, closer: seenClose ? [...before.closer, ...inLook(person, look)] : before.closer };
      const other = await tap(after);
      return same(one, other) ? "" : `${show(after)}: ${told(other)}, without the person ${told(one)}`;
    });
  });

  it("gives the same answer when the whole picture or only the closer look finds something", async () => {
    await always(7, async (random) => {
      // What is behind: nothing, something big, a person or an animal, or both. The whole picture always has that.
      const [big, person] = [random.chance(0.5), random.chance(0.4)];
      const { things, at, picture, look } = realThings(random, SEEN, random.chance(0.3) ? anyKind : thingKind);
      if (!things.length) return undefined;
      const behind: Row[] = [];
      if (big) behind.push(row(random.one(bigKinds), clip(boxAt(0.5, 0.5, random.between(0.95, 1))), random.between(SEEN, 0.98)));
      if (person) behind.push(row(random.one(["Person", "Person", "Dog", "Notepaper"] as const), clip(boxAt(at.x, at.y, random.between(0.6, 1.4))), random.between(SEEN, 0.98)));
      // On a person or an animal, what only the closer look finds must be a little surer (older tests ask for both).
      if ((person || things.some((one) => isNever(kindOfRow(one)))) && things.some((one) => sureOf(one) < KNOWN)) return undefined;
      // In a closer look, something big of the same kind as the one behind it is a part of that one.
      if (big && things.some((one) => isBig(kindOfRow(one)) && alike(kindOfRow(one), kindOfRow(behind[0]!)))) return undefined;
      const [close, far] = [things.flatMap((one) => inLook(one, look)), behind.flatMap((one) => inLook(one, look))];
      const scenes: Scene[] = [
        { whole: [...behind, ...things], closer: [], at, picture }, { whole: [...behind, ...things], closer: [...far, ...close], at, picture },
        { whole: behind, closer: close, at, picture }, { whole: behind, closer: [...far, ...close], at, picture },
      ];
      const answers: Answer[] = [];
      for (const scene of scenes) answers.push(await tap(scene));
      return answers.every((answer) => same(answer, answers[0]!)) ? "" : `${show(scenes[1]!)}: ${answers.map(told).join(" | ")}`;
    });
  });

  it("with everything a little surer, never goes from an item to nothing", async () => {
    await always(8, async (random) => {
      const scene = looseScene(random);
      const one = await tap(scene);
      if (one.result !== "item") return undefined;
      const by = random.between(0.02, 0.25);
      const surer = (rows: Row[]) => rows.map(({ thing, never, box: [score, ...place] }): Row => ({ thing: { ...thing, score: thing.score + by }, never: { ...never, score: never.score + by }, box: [score + by, ...place] }));
      // Something just too faint to be seen may show up too.
      const spot = lookOf(scene);
      const hidden = random.chance(0.5) ? [row(anyKind(random), boxAt((scene.at.x - spot.x) / spot.w, (scene.at.y - spot.y) / spot.h, random.between(0.1, 0.6)), FAINT - 0.001)] : [];
      const before = { ...scene, closer: [...scene.closer, ...hidden] };
      if (!same(await tap(before), one)) return `${show(before)}: the last one changes the answer`;
      const other = await tap({ ...scene, whole: surer(scene.whole), closer: surer(before.closer) });
      return other.result === "nothing" ? `${show(before)}: ${told(one)}, ${by.toFixed(2)} surer ${told(other)}` : "";
    });
  });

  it("with another category in the same place, as sure, never gives an item whose kind is known", async () => {
    await always(10, async (random) => {
      const scene = random.chance(0.5) ? looseScene(random) : (() => { const { things, at, picture, look } = realThings(random); return { whole: random.chance(0.5) ? things : [], closer: things.flatMap((one) => inLook(one, look)), at, picture }; })();
      const one = await tap(scene);
      if (one.result !== "item") return undefined;
      const look = lookOf(scene);
      const inWhole = ({ x, y, w, h }: Box) => ({ x: look.x + x * look.w, y: look.y + y * look.h, w: w * look.w, h: h * look.h });
      const second = (all: Row[], place: (box: Box) => Box): Row[] => all.flatMap((its) => {
        if (isNever(kindOfRow(its)) || !sameBox(place(clip(placeOf(its))), one.box)) return [its];
        const name = (() => { for (;;) { const other = thingKind(random); if (categoryOf(kindOf(other)) !== categoryOf(kindOfRow(its))) return other; } })();
        const score = row(name, WHOLE, Math.min(0.98, sureOf(its) * random.between(ABOUT + 0.01, 1.3))).box[0];
        if (random.chance(0.3)) return [{ ...its, rival: { kind: kindOf(name), score: Math.min(score, its.thing.score) } }];
        // A little beside it, but in the same place.
        const { x, y, w, h } = clip(placeOf(its));
        const moved = random.chance(0.5) ? { x, y, w, h } : clip({ x: x + random.between(-0.08, 0.08) * w, y: y + random.between(-0.08, 0.08) * h, w, h });
        const added = { ...moveRow(row(name, WHOLE), moved), thing: { kind: kindOf(name), score } };
        return [its, { ...added, box: [score, ...added.box.slice(1)] as Row["box"] }];
      });
      const more = { ...scene, whole: second(scene.whole, (box) => box), closer: second(scene.closer, inWhole) };
      const other = await tap(more);
      return other.result === "item" && sameBox(one.box, other.box) ? `${show(more)}: ${told(other)}` : "";
    });
  });

  it("with two equal things moved together, a tap halfway is no item until they are one, and then it is", async () => {
    await always(11, async (random) => {
      const { at, picture, look } = realThings(random);
      const [w, h, turn] = [random.between(0.1, 0.4), random.between(0.1, 0.4), random.between(0, Math.PI * 2)];
      const name = random.one(["Cup", "Watch", "Cell Phone", "Bottle", "Laptop", "Chair", "Car"] as const);
      const sures = [random.between(KNOWN, 0.98), random.between(KNOWN, 0.98)];
      const where = random.whole(0, 2);
      const behind = random.chance(0.4) ? [row(random.one(bigKinds.filter((kind) => !alike(kindOf(kind), kindOf(name)))), clip(boxAt(0.5, 0.5, 0.98)), random.between(SEEN, 0.98))] : [];
      if (!fits(boxAt(at.x, at.y, w * look.w, h * look.h))) return undefined;
      let before = "";
      for (let step = 40; step >= 0; step--) {
        const [dx, dy] = [(Math.cos(turn) * w * step) / 80, (Math.sin(turn) * h * step) / 80];
        const box = (side: number) => boxAt(at.x + side * dx * look.w, at.y + side * dy * look.h, w * look.w, h * look.h);
        // The picture's edge would cut one of them, and then the finger is no longer halfway.
        if (!fits(box(-1)) || !fits(box(1))) continue;
        const two = [row(name, box(-1), sures[0]), row(name, box(1), sures[1])];
        const answer = await tap({ whole: where < 2 ? [...behind, ...two] : behind, closer: where > 0 ? two.flatMap((one) => inLook(one, look)) : [], at, picture });
        const known = overlap(box(-1), box(1));
        if (near(known, ONE)) continue;
        const wanted = known >= ONE ? "item" : "closer";
        if (answer.result !== wanted) return `${name} ${sures.map((sure) => sure.toFixed(2)).join("/")}, overlap ${known.toFixed(3)}, ${["whole", "both", "closer"][where]}${behind.length ? ", on something big" : ""}: ${told(answer)}, one step before ${before}`;
        before = answer.result;
      }
      return "";
    });
  });

  it("with two or three things that pass each other, all in every picture, keeps every number", async () => {
    await always(12, async (random) => {
      const count = random.whole(2, 3);
      const [size, frames] = [random.between(0.06, 0.2), random.whole(6, 60)];
      // How far beside each other they pass. Mostly right over each other, for otherwise they are never in one place.
      const beside = random.one([0, 0.05, 0.2, 0.5]) * size;
      const alikes = random.chance(0.6);
      const middleTime = random.between(2, frames - 3);
      const things = Array.from({ length: count }, () => {
        const [speed, turn] = [random.between(0.1, 1) * size * random.one([0.1, 0.3, 0.95]), random.between(0, Math.PI * 2)];
        const [w, h] = [size * random.between(0.95, 1.05), size * random.between(0.95, 1.05)];
        const [vx, vy] = [Math.cos(turn) * speed, Math.sin(turn) * speed];
        // All come close to the middle at about the same time.
        return { name: alikes ? ("Cup" as const) : random.one(["Cup", "Watch", "Cell Phone", "Bottle"] as const), sure: random.between(0.5, 0.95), w, h, vx, vy, x: 0.5 + random.between(-1, 1) * beside, y: 0.5 + random.between(-1, 1) * beside };
      });
      const boxOf = ({ x, y, vx, vy, w, h }: (typeof things)[number], frame: number) => boxAt(x + vx * (frame - middleTime), y + vy * (frame - middleTime), w, h);
      const pairs = things.flatMap((one, i) => things.slice(0, i).map((other) => [one, other] as const));
      const apart = (frame: number) => pairs.every(([one, other]) => overlap(boxOf(one, frame), boxOf(other, frame)) === 0);
      // Without a moment in one place there is nothing to show.
      if (!Array.from({ length: frames }, (_, frame) => frame).some((frame) => pairs.some(([one, other]) => overlap(boxOf(one, frame), boxOf(other, frame)) >= 0.5))) return undefined;
      if (!apart(0) || !apart(1) || !apart(frames - 1)) return undefined;
      for (let frame = 0; frame < frames; frame++) if (!things.every((one) => fits(boxOf(one, frame)))) return undefined;
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const numbers: number[][] = [];
      for (let frame = 0; frame < frames; frame++) {
        scene.whole = random.shuffled(things.map((one) => row(one.name, boxOf(one, frame), Math.min(0.98, one.sure + random.between(-0.05, 0.05)))));
        const shown = await eyes.look(camera);
        if (!apart(frame)) continue;
        numbers.push(things.map((one) => { const { x, y } = middle(boxOf(one, frame)); return shown.map(({ id, box }) => ({ id, far: Math.hypot(middle(box).x - x, middle(box).y - y) })).sort((a, b) => a.far - b.far)[0]?.id ?? 0; }));
      }
      // Whoever is apart again must have the number it began with, so no swap is ever allowed, not even between two cups.
      const wrong = numbers.find((its) => its.join() !== numbers[0]!.join() || new Set(its).size < count || its.includes(0));
      return wrong ? `${things.map((one) => `${one.name} ${one.w.toFixed(3)}x${one.h.toFixed(3)} by ${one.vx.toFixed(3)}/${one.vy.toFixed(3)} at ${middle(boxOf(one, 0)).x.toFixed(3)}/${middle(boxOf(one, 0)).y.toFixed(3)}`).join(", ")}, ${frames} pictures: ${numbers.map((its) => its.join("")).join(" ")}` : "";
    });
  });

  it("with neighbours that never overlap, still or moving together, never swaps or takes a number", async () => {
    await always(13, async (random) => {
      const [w, h] = [random.between(0.06, 0.14), random.between(0.06, 0.14)];
      // Side by side, up to touching each other, or too far apart to jump there. In between, a tap may not see that there
      // is a neighbour, and then nobody can tell it from a jump. Some are only ever found by the closer look.
      const across = random.chance(0.5);
      let edge = random.between(0.1, 0.2);
      const things = Array.from({ length: random.whole(2, 4) }, () => {
        const size = random.between(0.9, 1.1);
        const box = across ? { x: edge, y: 0.45 + random.between(-0.3, 0.3) * h, w: w * size, h: h * size } : { x: 0.45 + random.between(-0.3, 0.3) * w, y: edge, w: w * size, h: h * size };
        edge += (across ? box.w : box.h) * (1.001 + (random.chance(0.7) ? random.between(0, 0.3) : random.between(0.8, 1.2)));
        return { name: random.chance(0.8) ? ("Watch" as const) : random.one(["Cup", "Cell Phone"] as const), sure: random.one([0.35, 0.45, 0.9]), only: random.chance(0.4), box };
      });
      if (!things.every(({ box }) => fits(box))) return undefined;
      const by = random.chance(0.4) ? { x: 0, y: 0 } : { x: random.between(-0.4, 0.4) * w, y: random.between(-0.4, 0.4) * h };
      // An empty look takes time too, or comes in between, as when the camera stops for a moment.
      const waits = random.chance(0.5);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const numbers = things.map(() => 0);
      const [missing, time, film] = [things.map(() => -1), { now: 0 }, [] as string[]];
      /** When a look last saw it, or else a tap found it first. */
      const lastSeen: (number | undefined)[] = things.map(() => undefined);
      const placed = things.map(({ box }) => box);
      // Further than half its own size from where a look last saw it, each may as well be its neighbour. Nobody can tell
      // then whether the camera moved on or stopped, so every look counts.
      const tooFar = () => placed.some(({ w, h }, i) => {
        const since = lastSeen[i] === undefined ? 0 : looks - lastSeen[i]!;
        return Math.hypot(by.x / w, by.y / h) * since > 0.48;
      });
      let [wrong, looks] = [false, 0];
      const give = (i: number, id: number) => {
        film.push(`${i} is ${id}`);
        wrong ||= id === 0 || (numbers[i] !== 0 && numbers[i] !== id) || numbers.some((other, j) => j !== i && other === id);
        numbers[i] ||= id;
      };
      for (let steps = random.whole(3, 9), step = 0; step < steps && !wrong; step++) {
        const what = random.one(["look", "empty", "tap", "tap"] as const);
        film.push(what);
        if (what !== "tap") {
          if (what === "look" || !waits) time.now += 1;
          for (const [i, { box }] of things.entries()) placed[i] = { ...box, x: box.x + by.x * time.now, y: box.y + by.y * time.now };
          if (!placed.every(fits)) return undefined;
          scene.whole = what === "empty" ? [] : things.flatMap(({ name, sure, only }, i) => (only ? [] : [row(name, placed[i]!, sure)]));
          looks += 1;
          if (tooFar()) return undefined;
          const shown = await eyes.look(camera);
          for (const [i, { only }] of things.entries()) {
            if (what === "look" && !only) [missing[i], lastSeen[i]] = [0, looks];
            else if (missing[i]! >= 0) missing[i]! += 1;
            if (missing[i]! > GAP) return undefined;
          }
          if (what === "look") for (const { id, box } of shown) {
            const far = placed.map((other, i) => ({ i, far: Math.hypot(middle(box).x - middle(other).x, middle(box).y - middle(other).y) })).filter(({ i }) => !things[i]!.only).sort((a, b) => a.far - b.far)[0];
            if (far) give(far.i, id);
          }
          continue;
        }
        const i = random.whole(0, things.length - 1);
        const at = middle(placed[i]!);
        scene.closer = placed.flatMap((box, j) => inLook(row(things[j]!.name, box, things[j]!.sure), lookOf({ at, picture: camera })));
        const answer = await eyes.tap(camera, at);
        give(i, "thing" in answer ? answer.thing.id : 0);
        missing[i] = 0;
        lastSeen[i] ??= looks;
      }
      if (!numbers.some(Boolean)) return undefined;
      return wrong ? `${things.map(({ name, sure, only, box }) => `${name} ${sure}${only ? " only closer" : ""} ${Object.values(box).map((n) => n.toFixed(3)).join("/")}`).join(", ")} by ${by.x.toFixed(3)}/${by.y.toFixed(3)}${waits ? " waits" : ""}: ${film.join(", ")}` : "";
    });
  });

  it("gives the same numbers with one to three empty looks anywhere", async () => {
    await always(9, async (random) => {
      // Things that never touch. Some have a box, some are too weak for one, and some only the closer look finds.
      const size = 0.1;
      const inRow = random.chance(0.3);
      // The camera may move along. An empty look takes time too, or comes in between, as when the camera stops for a moment.
      const by = inRow || random.chance(0.5) ? { x: 0, y: 0 } : { x: random.between(-0.04, 0.04), y: random.between(-0.04, 0.04) };
      const [moves, waits] = [by.x !== 0, random.chance(0.5)];
      const things = Array.from({ length: random.whole(1, 5) }, (_, i) => ({
        name: random.chance(0.7) ? ("Watch" as const) : random.one(["Cup", "Cell Phone", "Traffic Sign", "Chair"] as const),
        sure: random.one([0.35, 0.45, 0.9]),
        only: !moves && random.chance(0.3),
        at: inRow ? { x: 0.15 + i * 0.13, y: 0.5 } : { x: random.between(0.1, 0.9), y: random.between(0.1, 0.9) },
      })).filter((one, i, all) => all.slice(0, i).every(({ at }) => Math.abs(at.x - one.at.x) > size * (moves ? 3 : 1.2) || Math.abs(at.y - one.at.y) > size * (moves ? 3 : 1.2)));
      type Step = { do: "look"; surer: boolean } | { do: "tap"; one: number } | { do: "empty" };
      const steps: Step[] = Array.from({ length: random.whole(3, 8) }, () => (random.chance(0.5) ? { do: "look", surer: random.chance(0.3) } : { do: "tap", one: random.whole(0, things.length - 1) }));
      // Never more than three in a row.
      const places = new Map(Array.from({ length: random.whole(1, 3) }, () => [random.whole(0, steps.length), random.whole(1, 3)]));
      const more = [...steps, undefined].flatMap((step, i): Step[] => [...Array.from({ length: places.get(i) ?? 0 }, (): Step => ({ do: "empty" })), ...(step ? [step] : [])]);
      // A number is kept through three looks in a row without the thing, whether they are empty or see only other things.
      const missing = things.map(() => -1);
      // After one look nobody knows how a thing moves, so it may not go further than its own size while it is missing.
      const [looks, far] = [things.map(() => 0), things.map(() => 0)];
      for (const step of more) {
        const passes = step.do === "look" || (step.do === "empty" && !waits);
        for (const [i, { only, sure }] of things.entries()) {
          const found = step.do === "tap" ? step.one === i : step.do === "look" && (!only || step.surer);
          if (found) missing[i] = 0;
          else if (step.do !== "tap" && missing[i]! >= 0) missing[i]! += 1;
          if (missing[i]! > GAP) return undefined;
          if (passes) far[i]! += Math.hypot(by.x, by.y);
          if (found && looks[i] === 1 && far[i]! > size * 0.98) return undefined;
          // The first tap or box gives the number. After that, only looks move it on.
          if (found && (looks[i] ? step.do === "look" : step.do === "tap" || (step.do === "look" && step.surer) || sure >= SHOW)) [looks[i], far[i]] = [looks[i]! + 1, 0];
        }
      }
      async function numbers(film: Step[]) {
        const scene = { whole: [] as Row[], closer: [] as Row[] };
        const eyes = eyesOn(scene);
        const given: string[] = [];
        let time = -1;
        for (const step of film) {
          // A tap is on the picture of the last look.
          if (time < 0 || step.do === "look" || (step.do === "empty" && !waits)) time += 1;
          const placed = things.map((one) => ({ ...one, at: { x: one.at.x + by.x * time, y: one.at.y + by.y * time } }));
          if (placed.some(({ at }) => at.x < 0.06 || at.x > 0.94 || at.y < 0.06 || at.y > 0.94)) return undefined;
          const now = placed.map((one) => row(one.name, boxAt(one.at.x, one.at.y, size), one.sure));
          scene.whole = step.do === "empty" ? [] : now.filter((_, i) => !things[i]!.only);
          if (step.do === "look" && step.surer) scene.whole = placed.map((one) => row(one.name, boxAt(one.at.x, one.at.y, size), 0.95));
          if (step.do === "tap") {
            const { at } = placed[step.one]!;
            scene.closer = now.flatMap((one) => inLook(one, lookOf({ at, picture: camera })));
            const answer = await eyes.tap(camera, at);
            given.push("thing" in answer ? `${step.one} is ${answer.thing.id}` : answer.result);
          } else {
            const shown = await eyes.look(camera);
            if (step.do === "look") given.push(placed.map(({ at }, i) => { const its = shown.find(({ box }) => holds(box, at)); return its ? `${i} is ${its.id}` : ""; }).filter(Boolean).join(", "));
          }
        }
        return given;
      }
      const [one, other] = [await numbers(steps), await numbers(more)];
      // An empty look may keep a box that was there, but whatever has a number has the same one.
      if (!one || !other) return undefined;
      const all = (given: string[]) => [...new Set(given.flatMap((line) => line.split(", ")).filter(Boolean))].sort().join(", ");
      const story = more.map((step) => (step.do === "tap" ? `tap ${step.one}` : step.do === "look" && step.surer ? "surer look" : step.do)).join(", ");
      return all(one) === all(other) ? "" : `${things.map(({ name, sure, only, at }) => `${name} ${sure}${only ? " closer only" : ""} ${at.x.toFixed(2)}/${at.y.toFixed(2)}`).join(", ")}, by ${by.x.toFixed(3)}/${by.y.toFixed(3)}${waits ? " waits" : ""}: ${story}: ${all(other)}, without empty looks ${all(one)}`;
    });
  });

  it("with two small things tied in the whole picture, never returns one as an item unless something clearly smaller is on top", async () => {
    await always(14, async (random) => {
      const picture = random.chance(0.5) ? square : camera;
      const at = { x: random.between(0.2, 0.8), y: random.between(0.2, 0.8) };
      const look = lookOf({ at, picture });
      const makeSmall = () => {
        const w = random.between(0.1, 0.28);
        const h = random.between(0.1, 0.28);
        const x = at.x + random.between(-0.35, 0.35) * w;
        const y = at.y + random.between(-0.35, 0.35) * h;
        const box = clip(boxAt(x, y, w, h));
        const name = (() => { for (;;) { const next = thingKind(random); if (!isBig(kindOf(next))) return next; } })();
        return row(name, box, random.between(SEEN, 0.98));
      };
      const whole = [makeSmall(), makeSmall()];
      const clearWhole = settle(whole).filter((one) => one.sure >= SEEN && holds(one.box, at) && !isNever(one.kind) && !isBig(one.kind));
      if (clearWhole.length < 2) return undefined;
      // Check whether the whole picture actually has a tie between two small things under the finger.
      const areaOf = (box: Box) => box.w * box.h;
      const awayFrom = (box: Box) => Math.hypot((at.x - middle(box).x) / box.w, (at.y - middle(box).y) / box.h);
      const smallest = Math.min(...clearWhole.map(({ box }) => areaOf(box)));
      const alikes = clearWhole.filter(({ box }) => areaOf(box) <= smallest * 1.5).sort((a, b) => awayFrom(a.box) - awayFrom(b.box));
      if (alikes.length < 2 || awayFrom(alikes[1]!.box) - awayFrom(alikes[0]!.box) >= 0.1) return undefined;
      // Closer look: either a shifted/surer copy of one of the tied things (the exact danger), or random rows.
      const closer: Row[] = [];
      if (random.chance(0.7)) {
        const picked = random.one(whole);
        const box = placeOf(picked);
        const shifted = clip(boxAt(middle(box).x + random.between(-0.04, 0.04), middle(box).y + random.between(-0.04, 0.04), box.w, box.h));
        closer.push(...inLook(row(kinds[kindOfRow(picked)]!, shifted, random.between(0.85, 0.98)), look));
      }
      if (random.chance(0.5)) {
        const extra = makeSmall();
        closer.push(...inLook(extra, look));
      }
      const scene: Scene = { whole: random.shuffled(whole), closer, at, picture };
      const answer = await tap(scene);
      if (answer.result !== "item" || !answer.box) return "";
      const clearlySmaller = alikes.every(({ box }) => areaOf(answer.box!) * 1.5 < areaOf(box));
      return clearlySmaller ? "" : `${show(scene)}: ${told(answer)}`;
    });
  });

  it("drops the outline on the first look with only a person, animal or paper in its very place", async () => {
    await always(15, async (random) => {
      const name = thingKind(random);
      const neverName = random.one(neverKinds);
      const w = random.between(0.08, 0.35);
      const h = random.between(0.08, 0.35);
      const box = boxAt(random.between(0.25, 0.75), random.between(0.25, 0.75), w, h);
      if (!fits(box)) return undefined;
      const firstRows: Row[] = [row(name, box, random.between(SHOW, 0.98))];
      if (random.chance(0.6)) {
        const personBox = clip(boxAt(middle(box).x, middle(box).y, Math.min(0.95, w * random.between(1.6, 2.5)), Math.min(0.95, h * random.between(1.6, 2.5))));
        firstRows.push(row("Person", personBox, random.between(SEEN, 0.98)));
      }
      const scene = { whole: firstRows, closer: [] as Row[] };
      const tracked = eyesOn(scene);
      const shown = await tracked.look(camera);
      if (shown.length !== 1) return undefined;
      const lastBox = shown[0]!.box;
      // The model never gives twice exactly the same box.
      const near = clip(boxAt(middle(lastBox).x + random.between(-0.05, 0.05) * lastBox.w, middle(lastBox).y + random.between(-0.05, 0.05) * lastBox.h, lastBox.w * random.between(0.92, 1.08), lastBox.h * random.between(0.92, 1.08)));
      scene.whole = [row(neverName, near, random.between(SEEN, 0.98))];
      for (let i = 1; i <= 3; i++) {
        const next = await tracked.look(camera);
        if (next.length !== 0) return `${name} then ${neverName} at look ${i}: ${next.length} outline(s) left`;
      }
      return "";
    });
  });
});

describe("a tie of the whole picture when the closer look moves one thing (S2.3)", () => {
  const picture: Picture = { width: 1000, height: 1000 };
  const at = { x: 0.5, y: 0.5 };
  const watch = row("Watch", boxAt(0.45, 0.5, 0.2, 0.2), 0.8);
  const phone = row("Cell Phone", boxAt(0.55, 0.5, 0.2, 0.2), 0.8);
  it.each([
    ["watch in closer, watch first", [watch, phone], row("Watch", boxAt(0.34, 0.5, 0.4, 0.4), 0.95)],
    ["watch in closer, phone first", [phone, watch], row("Watch", boxAt(0.34, 0.5, 0.4, 0.4), 0.95)],
    ["phone in closer, watch first", [watch, phone], row("Cell Phone", boxAt(0.66, 0.5, 0.4, 0.4), 0.95)],
    ["phone in closer, phone first", [phone, watch], row("Cell Phone", boxAt(0.66, 0.5, 0.4, 0.4), 0.95)],
  ] as const)("asks to move closer: %s", async (_, whole, closer) => {
    expect(await tap({ whole: [...whole], closer: [closer], at, picture })).toEqual({ result: "closer" });
  });
});

describe("a watch outline when a person takes its exact place (S2.6)", () => {
  it("drops the outline on the first look instead of waiting three looks", async () => {
    const watch = row("Watch", boxAt(0.5, 0.5, 0.15, 0.15), 0.9);
    const largerPerson = row("Person", boxAt(0.5, 0.5, 0.6, 0.8), 0.9);
    const scene = { whole: [watch, largerPerson], closer: [] as Row[] };
    const eyes = eyesOn(scene);
    const first = await eyes.look(camera);
    expect(first).toHaveLength(1);
    scene.whole = [row("Person", first[0]!.box, 0.9)];
    expect(await eyes.look(camera)).toEqual([]);
    expect(await eyes.look(camera)).toEqual([]);
    expect(await eyes.look(camera)).toEqual([]);
  });
});

describe("one thing that the model reports twice (S2.3)", () => {
  const at = { x: 0.5, y: 0.5 };
  const logit = (sure: number) => Math.log(sure / (1 - sure));
  const place = boxAt(0.5, 0.5, 0.3, 0.3);
  const phone = row("Cell Phone", place, 0.88);
  const phoneOrBook = { ...row("Cell Phone", place, 0.88), rival: { kind: kindOf("Book"), score: logit(0.87) } };
  it("asks first when one of the two answers was nearly a book, in either order", async () => {
    for (const whole of [[phone, phoneOrBook], [phoneOrBook, phone]]) expect(await tap({ whole, closer: [], at, picture: camera })).toMatchObject({ result: "ask" });
  });
  it("gives no outline and no item to a phone in the very box of a clear person, and both to one just inside it", async () => {
    const person = row("Person", place, 0.95);
    for (const [size, outlines] of [[0.3, 0], [0.27, 1]] as const) {
      const held = row("Cell Phone", boxAt(0.5, 0.5, size, size), 0.9);
      for (const whole of [[person, held], [held, person]]) {
        const scene = { whole, closer: [] as Row[] };
        expect(await eyesOn(scene).look(camera)).toHaveLength(outlines);
        const { result } = await tap({ ...scene, at, picture: camera });
        if (outlines) expect(result).toBe("item");
        else expect(result).not.toBe("item");
      }
    }
  });
});

describe("the number of a small thing", () => {
  it("is its own when two watches overlap and each is tapped at its free edge (S2.2)", async () => {
    const [left, right] = [row("Watch", boxAt(0.475, 0.5, 0.2, 0.2), 0.9), row("Watch", boxAt(0.525, 0.5, 0.2, 0.2), 0.9)];
    for (const looked of [false, true]) {
      const scene = { whole: [left, right], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      if (looked) await eyes.look(square);
      const ids: number[] = [];
      for (const x of [0.39, 0.61, 0.39]) {
        const answer = await eyes.tap(square, { x, y: 0.5 });
        ids.push("thing" in answer ? answer.thing.id : 0);
      }
      expect(ids[0]).toBeGreaterThan(0);
      expect(ids[1]).not.toBe(ids[0]);
      expect(ids[2]).toBe(ids[0]);
    }
  });
  it("stays when the phone moves on fast while the thing is missing for one to three looks (S2.2)", async () => {
    await always(17, async (random) => {
      const [w, h] = [random.between(0.05, 0.2), random.between(0.05, 0.2)];
      const angle = random.between(0, 2 * Math.PI);
      const by = { x: Math.cos(angle) * w * random.between(0, 0.75), y: Math.sin(angle) * h * random.between(0, 0.75) };
      const start = { x: random.between(0.15, 0.85), y: random.between(0.15, 0.85) };
      const seenFirst = random.whole(1, 3);
      const missing = random.whole(1, GAP);
      const still = random.chance(0.5) ? seenFirst - 1 : 0; // it may start to move just when it is missed
      const boxes = Array.from({ length: seenFirst + missing + 2 }, (_, i) => boxAt(start.x + by.x * Math.max(0, i - still), start.y + by.y * Math.max(0, i - still), w, h));
      if (!boxes.every(fits)) return undefined;
      const name = thingKind(random);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const ids: number[][] = [];
      for (const [i, box] of boxes.entries()) {
        scene.whole = i >= seenFirst && i < seenFirst + missing ? [] : [row(name, box, 0.9)];
        ids.push((await eyes.look(camera)).map(({ id }) => id));
      }
      const after = ids.slice(seenFirst + missing);
      return after.every((one) => one.length === 1 && one[0] === ids[0]![0]) ? "" : `${name} ${w.toFixed(2)}/${h.toFixed(2)} by ${by.x.toFixed(3)}/${by.y.toFixed(3)}, seen ${seenFirst}, missing ${missing}: ${JSON.stringify(ids)}`;
    });
  });
});

describe("what people see and what they tap", () => {
  it("have the same number, also after things were missing, moved or came where others were (S2.2)", async () => {
    await always(18, async (random) => {
      const names = Array.from({ length: random.whole(2, 4) }, () => { for (;;) { const name = thingKind(random); if (!isBig(kindOf(name))) return name; } });
      const spots = Array.from({ length: 3 }, () => ({ x: random.between(0.2, 0.8), y: random.between(0.2, 0.8) }));
      const sizes = names.map(() => random.between(0.1, 0.25));
      const sures = names.map(() => random.between(SHOW, 0.98));
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const story: string[] = [];
      for (let i = 0; i < 6; i++) {
        const free = random.shuffled(spots);
        scene.whole = names.flatMap((name, n) => (n < free.length && random.chance(0.6) ? [row(name, boxAt(free[n]!.x, free[n]!.y, sizes[n]!, sizes[n]!), sures[n]!)] : []));
        const outlines = await eyes.look(camera);
        story.push(`${scene.whole.map((one) => `${kinds[kindOfRow(one)]} ${told({ result: sureOf(one).toFixed(2), box: placeOf(one) })}`).join(" + ") || "nothing"} gives ${outlines.map(({ id, box }) => told({ result: `${id}`, box })).join(" + ")}`);
        for (const { id, box } of outlines) {
          // Where two outlines hold the spot, either may be meant.
          if (outlines.some((other) => other.id !== id && holds(other.box, middle(box)))) continue;
          const answer = await eyes.tap(camera, middle(box));
          if ("thing" in answer && overlap(answer.thing.box, box) > 0.65 && answer.thing.id !== id) return `${story.join("; ")}: the tap on ${id} gives ${answer.thing.id}`;
        }
      }
      return "";
    });
  });

  it("is no outline on somebody who turns out to be where the thing was, whatever size they had around it before (S2.6)", async () => {
    await always(19, async (random) => {
      const name = thingKind(random);
      const [w, h] = [random.between(0.08, 0.3), random.between(0.08, 0.3)];
      const at = { x: random.between(0.35, 0.65), y: random.between(0.35, 0.65) };
      const larger = random.between(1.02, 2);
      const box = boxAt(at.x, at.y, w, h);
      const hand = clip(boxAt(at.x, at.y, w * larger, h * larger));
      const scene = { whole: [row(name, box, 0.9), row("Person", hand, 0.9)], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      if ((await eyes.look(camera)).length !== 1) return undefined;
      scene.whole = [row("Person", box, 0.9)];
      const left = await eyes.look(camera);
      return left.length ? `${name} in a hand ${larger.toFixed(2)} times as large: its outline stays on the person` : "";
    });
  });
});

describe("the six outlines", () => {
  it("go to what is seen now before what is only missing (S2.1, S2.2)", async () => {
    await always(20, async (random) => {
      const cells = random.shuffled(Array.from({ length: 12 }, (_, i) => ({ x: 0.125 + 0.25 * (i % 4), y: 0.2 + 0.3 * Math.floor(i / 4) })));
      const all = cells.map((at) => ({ at, name: thingKind(random), sure: random.between(SHOW, 0.98) }));
      const before = random.whole(1, 8);
      const now = all.slice(before, before + random.whole(1, 4));
      const rows = (some: typeof all) => some.map(({ at, name, sure }) => row(name, boxAt(at.x, at.y, 0.12, 0.12), sure));
      const scene = { whole: rows(all.slice(0, before)), closer: [] as Row[] };
      const eyes = eyesOn(scene);
      for (let i = random.whole(1, 3); i > 0; i--) await eyes.look(camera);
      scene.whole = rows(now);
      const outlines = await eyes.look(camera);
      const without = now.filter(({ at }) => !outlines.some(({ box }) => holds(box, at)));
      return without.length ? `${before} before, ${now.length} now: no outline on ${without.map(({ name }) => name).join(", ")}` : "";
    });
  });
});

describe("things that stand still", () => {
  it("keep their numbers when others beside them, also partly behind them, come and go (S2.2)", async () => {
    await always(21, async (random) => {
      const wanted = random.whole(2, 5);
      const things: Row[] = [];
      for (let tries = 0; things.length < wanted && tries < 60; tries++) {
        const beside = things.length && random.chance(0.6) ? placeOf(random.one(things)) : undefined;
        const box = beside
          ? { ...beside, x: beside.x + random.between(-0.5, 0.5) * beside.w, y: beside.y + random.between(-0.2, 0.2) * beside.h }
          : boxAt(random.between(0.25, 0.75), random.between(0.25, 0.75), random.between(0.12, 0.3), random.between(0.12, 0.3));
        if (!fits(box)) continue;
        const name = thingKind(random);
        // Each kind once, so what is seen says which one it is. And no two in one place, for those are one thing.
        if (things.some((other) => alike(kindOfRow(other), kindOf(name)) || overlap(placeOf(other), box) >= 0.62)) continue;
        things.push(row(name, box, random.between(SHOW, 0.98)));
      }
      if (things.length < 2) return undefined;
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const numbers = new Map<Row, number>();
      const missing = new Map<Row, number>();
      const story: string[] = [];
      for (let look = 0; look < 7; look++) {
        scene.whole = random.shuffled(things.filter((one) => (missing.get(one) ?? 0) >= GAP || random.chance(0.6)));
        for (const one of things) missing.set(one, scene.whole.includes(one) ? 0 : (missing.get(one) ?? 0) + 1);
        const outlines = await eyes.look(camera);
        story.push(`${scene.whole.map((one) => `${kinds[kindOfRow(one)]} ${told({ result: "", box: placeOf(one) })}`).join(" + ") || "nothing"} gives ${outlines.map(({ id }) => id).join(", ")}`);
        for (const one of scene.whole) {
          const [best] = outlines.filter(({ box }) => overlap(box, placeOf(one)) > 0.95);
          if (!best) continue;
          const before = numbers.get(one);
          if (before !== undefined && before !== best.id) return `${story.join("; ")}: ${kinds[kindOfRow(one)]} was ${before}, is ${best.id}`;
          numbers.set(one, best.id);
        }
      }
      return "";
    });
  });
});

describe("a kind that is not known", () => {
  it("is asked about first when two unlike kinds are about equally sure, also when neither has a category of its own (S2.3)", async () => {
    await always(22, async (random) => {
      const [one, other] = [thingKind(random), thingKind(random)];
      if (alike(kindOf(one), kindOf(other)) || isBig(kindOf(one)) || isBig(kindOf(other))) return undefined;
      const sure = random.between(0.5, 0.95);
      const box = boxAt(0.5, 0.5, random.between(0.1, 0.3), random.between(0.1, 0.3));
      const rows = random.chance(0.5)
        ? [row(one, box, sure), row(other, box, sure * random.between(0.9, 1))]
        : [{ ...row(one, box, sure), rival: { kind: kindOf(other), score: Math.log(sure / (1 - sure)) } }];
      const { result } = await eyesOn({ whole: rows, closer: [] }).tap(camera, { x: 0.5, y: 0.5 });
      return result === "item" ? `${one} or ${other} at ${sure.toFixed(2)} is taken for an item` : "";
    });
  });
});

describe("two things that cross", () => {
  it("never give a tap on the only outline the number of the other (S2.2, S2.3)", async () => {
    await always(23, async (random) => {
      const [one, other] = [thingKind(random), thingKind(random)];
      if (alike(kindOf(one), kindOf(other))) return undefined;
      const size = random.between(0.08, 0.25);
      const [left, right] = [random.between(0.2, 0.35), random.between(0.65, 0.8)];
      const [first, second] = [random.between(SHOW, 0.98), random.between(SHOW, 0.98)];
      const steps = random.whole(4, 12);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      for (let i = 0; i <= steps; i++) {
        const [x1, x2] = [left + ((right - left) * i) / steps, right - ((right - left) * i) / steps];
        scene.whole = [row(one, boxAt(x1, 0.5, size, size), first), row(other, boxAt(x2, 0.5, size, size), second)];
        for (const { id, box } of await eyes.look(camera)) {
          const answer = await eyes.tap(camera, middle(box));
          if ("thing" in answer && overlap(answer.thing.box, box) > 0.65 && answer.thing.id !== id) return `${one} ${first.toFixed(2)} and ${other} ${second.toFixed(2)}, ${size.toFixed(2)} wide, look ${i} of ${steps}: the tap on ${id} gives ${answer.thing.id} (${answer.result})`;
        }
      }
      return "";
    });
  });
});

describe("a tap where no box is", () => {
  it("never sends what a closer look takes for a person or an animal (S2.3, S2.6)", async () => {
    await always(25, async (random) => {
      const names = Array.from({ length: random.whole(1, 9) }, () => thingKind(random));
      const spots = random.shuffled([0.17, 0.5, 0.83].flatMap((x) => [0.17, 0.5, 0.83].map((y) => ({ x, y }))));
      const whole = names.map((name, i) => row(name, boxAt(spots[i]!.x, spots[i]!.y, random.between(0.1, 0.2), random.between(0.1, 0.2)), random.between(SHOW, 0.98)));
      const living = random.one(neverKinds);
      const scene = { whole, closer: [row(living, boxAt(0.5, 0.5, 0.9, 0.9), random.between(SEEN + 0.01, 0.99))] };
      const eyes = eyesOn(scene);
      const boxes = await eyes.look(square);
      // Often everything has moved on since people saw the boxes.
      const [byX, byY] = random.chance(0.5) ? [random.between(-0.15, 0.15), random.between(-0.15, 0.15)] : [0, 0];
      scene.whole = whole.map((one) => { const { x, y, w, h } = placeOf(one); return moveRow(one, clip({ x: x + byX, y: y + byY, w, h })); }).filter(({ box: [, , , w, h] }) => w > 0.05 && h > 0.05);
      for (const one of scene.whole) {
        const at = middle(placeOf(one));
        if (boxes.some(({ box }) => holds(box, at))) continue;
        const { result } = await eyes.tap(square, at);
        if (result === "item" || result === "ask") return `${kinds[kindOfRow(one)]} at ${sureOf(one).toFixed(2)} has no box, a closer look sees ${living}, and the tap gives ${result}`;
      }
      return "";
    });
  });
});

describe("a small thing on something larger", () => {
  it("is not lost when the closer look is surer of it and has it a little beside the finger (S2.3)", async () => {
    await always(29, async (random) => {
      const [large, small] = [random.one(["Laptop", "Tablet", "Monitor/TV", "Desk", "Book"] as const), thingKind(random)];
      if (isBig(kindOf(small)) || alike(kindOf(large), kindOf(small))) return undefined;
      const at = { x: random.between(0.35, 0.65), y: random.between(0.35, 0.65) };
      const size = random.between(0.08, 0.2);
      const box = boxAt(at.x + random.between(-0.5, 0.5) * size, at.y + random.between(-0.5, 0.5) * size, size);
      const [sure, surer] = [random.between(SEEN, 0.6), random.between(0.6, 0.98)];
      const under = row(large, boxAt(0.5, 0.5, 0.9), random.between(KNOWN, 0.98));
      const look = lookOf({ at, picture: square });
      const scene = (place: Box): Scene => ({ whole: [under, row(small, box, sure)], closer: [...inLook(under, look), ...inLook(row(small, place, surer), look)], at, picture: square });
      const one = await tap(scene(box));
      const beside = { ...box, x: box.x + random.between(-0.12, 0.12) * size, y: box.y + random.between(-0.12, 0.12) * size };
      const other = await tap(scene(beside));
      if (!insideLook(box, look) || !insideLook(beside, look)) return undefined;
      return other.result === one.result && (!one.box || overlap(one.box, other.box!) > 0.5) ? "" : `${show(scene(beside))}: ${told(other)}, but with both in one place ${told(one)}`;
    });
  });
});

describe("a finger just beside something", () => {
  it("never gets what a finger on it would not get (S2.3, S2.6)", async () => {
    await always(27, async (random) => {
      const scene = random.chance(0.5) ? looseScene(random) : (() => {
        // A person, an animal or a paper in nearly the same place as something else.
        const { things, picture, look } = realThings(random);
        const [one] = things;
        if (!one) return undefined;
        const { x, y, w, h } = placeOf(one);
        const near = () => random.between(-0.1, 0.1);
        const living = row(random.one(neverKinds), clip({ x: x + near() * w, y: y + near() * h, w, h }), random.between(SEEN, 0.98));
        const whole = random.chance(0.8) ? [...things, living] : things;
        const at = { x: random.chance(0.5) ? x + w + random.between(0, 0.05) * look.w : x + random.between(0, 1) * w, y: y + random.between(0, 1) * h };
        if (at.x > 1) return undefined;
        const part = lookOf({ at, picture });
        return { whole, closer: random.chance(0.8) ? [...things, living].flatMap((thing) => inLook(thing, part)) : [], at, picture };
      })();
      if (!scene) return undefined;
      const one = await tap(scene);
      if (!one.box || holds(one.box, scene.at)) return undefined;
      const { x, y, w, h } = one.box;
      const on = { x: Math.min(x + w * (1 - 1e-6), Math.max(x + w * 1e-6, scene.at.x)), y: Math.min(y + h * (1 - 1e-6), Math.max(y + h * 1e-6, scene.at.y)) };
      // Both looks stay as they are, only the finger moves onto the thing.
      const look = lookOf(scene);
      const answers = decide(settle(scene.whole, FAINT), on, look, settle(scene.closer, FAINT));
      if (typeof answers === "string") return `${show(scene)}: ${told(one)}, but on it ${answers}`;
      return sameBox(answers.box, one.box) ? "" : `${show(scene)}: ${told(one)}, but on it ${told({ result: "", box: answers.box })}`;
    });
  });
});

describe("two of a kind that cross", () => {
  it("give a finger that is on only one of them that one, however much they overlap (S2.2, S2.3)", async () => {
    await always(28, async (random) => {
      const name = thingKind(random);
      if (isBig(kindOf(name))) return undefined;
      const size = random.between(0.1, 0.25);
      const share = random.between(0.02, 0.9);
      const [left, right] = [boxAt(0.5 - (size * share) / 2, 0.5, size), boxAt(0.5 + (size * share) / 2, 0.5, size)];
      const [first, second] = [random.between(KNOWN, 0.98), random.between(KNOWN, 0.98)];
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const far = (0.5 - size) / 4;
      for (const more of [far, (far * 2) / 3, far / 3, 0]) {
        scene.whole = random.shuffled([row(name, { ...left, x: left.x - more }, first), row(name, { ...right, x: right.x + more }, second)]);
        await eyes.look(square);
      }
      const edge = (right.x - left.x) / 2;
      for (const [at, box, other] of [[{ x: left.x + edge, y: 0.5 }, left, right], [{ x: right.x + right.w - edge, y: 0.5 }, right, left]] as const) {
        const look = lookOf({ at, picture: square });
        scene.closer = scene.whole.flatMap((one) => inLook(one, look));
        const answer = await eyes.tap(square, at);
        if ("thing" in answer && overlap(answer.thing.box, other) > overlap(answer.thing.box, box)) return `two of ${name}, ${first.toFixed(2)} and ${second.toFixed(2)} sure, ${size.toFixed(3)} wide and ${(size * share).toFixed(3)} apart: the tap on ${box === left ? "the left" : "the right"} one gives the other`;
      }
      return "";
    });
  });

  it("have two numbers for a finger that is on only one of them (S2.2)", async () => {
    await always(26, async (random) => {
      const name = thingKind(random);
      const size = random.between(0.1, 0.25);
      const share = random.between(0.02, 0.9);
      const [left, right] = [boxAt(0.5 - (size * share) / 2, 0.5, size), boxAt(0.5 + (size * share) / 2, 0.5, size)];
      // From here on they are one place, and so one thing.
      if (isBig(kindOf(name)) || overlap(left, right) >= ONE - 0.02) return undefined;
      const sure = random.between(SHOW, 0.98);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const far = (0.5 - size) / 4;
      for (const more of [far, (far * 2) / 3, far / 3, 0]) {
        scene.whole = random.shuffled([row(name, { ...left, x: left.x - more }, sure), row(name, { ...right, x: right.x + more }, sure)]);
        await eyes.look(square);
      }
      const edge = (right.x - left.x) / 2;
      const [one, other] = [await eyes.tap(square, { x: left.x + edge, y: 0.5 }), await eyes.tap(square, { x: right.x + right.w - edge, y: 0.5 })];
      if (!("thing" in one) || !("thing" in other)) return "";
      return one.thing.id === other.thing.id ? `two of ${name}, ${size.toFixed(2)} wide and ${(size * share).toFixed(2)} apart, both have number ${one.thing.id}` : "";
    });
  });
});

describe("a row of the same things that moves on steadily", () => {
  it("keeps its numbers when some of them are missed now and then (S2.2)", async () => {
    let resets = 0;
    let newIds = 0;
    await always(30, async (random) => {
      const name = random.one(["Watch", "Cup", "Bottle", "Sneakers", "Cell Phone"] as const);
      const count = random.whole(2, 4);
      const size = random.between(0.08, 0.14);
      const apart = size * random.between(1.05, 1.6);
      // Up to the place of the next one in each picture: the hardest case is a row that seems to stand still.
      const step = (random.chance(0.5) ? Math.min(apart, size * 1.08) * random.between(0.92, 1) : size * random.between(0.3, 1.05)) * random.one([1, -1]);
      const looks = random.whole(4, 7);
      const length = apart * (count - 1) + Math.abs(step) * (looks - 1) + 0.14 * size;
      if (length + size > 1) return undefined;
      const start = random.between(size / 2, 1 - size / 2 - length) + 0.07 * size;
      const from = Array.from({ length: count }, (_, i) => (step > 0 ? start : start + Math.abs(step) * (looks - 1)) + i * apart);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      // A hand never moves quite evenly.
      const along = Array.from({ length: looks }, (_, look) => look * step + (look ? random.between(-0.07, 0.07) * size : 0));
      // Half of the rows stop at some moment, once they moved. One may be missed in that very picture.
      const stop = random.chance(0.5) ? random.whole(3, looks) : looks;
      for (let look = stop; look < looks; look++) along[look] = along[stop - 1]! + random.between(-0.02, 0.02) * size;
      const numbers = new Map<number, number>();
      const missing = from.map(() => 0);
      const owner = new Map<number, number>();
      const uncertain = new Set<number>();
      let reset = false;
      const story: string[] = [];
      for (let look = 0; look < looks; look++) {
        const unseen = missing.map(Boolean);
        const there = from.map((x, i) => ({ i, x: x + along[look]! })).filter(({ i }) => {
          // The way it moves is known after two looks. One is missed once at a time, and never two of them together.
          const gone = look > 1 && missing.every((n) => n === 0) && random.chance(0.3);
          missing[i] = gone ? 1 : 0;
          return !gone;
        });
        // Retain the original story selection, including how a missed position was estimated.
        const off = (i: number, x: number) => { const before = from[i]! + along[look - 2]!; const last = unseen[i] ? 2 * before - from[i]! - along[look - 3]! : from[i]! + along[look - 1]!; return Math.min(Math.abs(x - last), Math.abs(x - 2 * last + before)) / size; };
        if (there.length < count && there.every(({ i, x }) => from.some((_, j) => j !== i && off(j, x) < off(i, x) + (look >= stop ? 0.35 : -0.1)))) return undefined;
        // Enumerate the possible omissions using the generated row, independently
        // of matching. Every survivor must fit the SAME translation.
        if (there.length < count) {
          for (let gone = 0; gone < count; gone++) {
            const slots = from.map((_, i) => i).filter(i => i !== gone);
            const previous = along[look - 1]!;
            const velocity = previous - along[look - 2]!;
            // Each measured difference has two ends at ±3%. A slot inferred
            // from another row member spans one more measured difference.
            const ahead = unseen.some(Boolean) ? 0.18 : 0.12;
            const fits = [0, 1].some(k => there.every(({ x }, j) =>
              Math.abs(x - from[slots[j]!]! - previous - k * velocity) <= (k ? ahead : 0.06) * size));
            if (fits) there.forEach(({ i }, j) => {
              if (i !== slots[j]) { uncertain.add(i); uncertain.add(slots[j]!); }
            });
          }
        }
        scene.whole = random.shuffled(there.map(({ x }) => row(name, boxAt(x, 0.5, size), 0.9)));
        const outlines = await eyes.look(square);
        story.push(`${there.map(({ i, x }) => `${i + 1} at ${x.toFixed(3)}`).join(", ")} gives ${outlines.map(({ id, box }) => `${id} at ${middle(box).x.toFixed(3)}`).join(", ")}`);
        for (const { i, x } of there) {
          const [best] = outlines.filter(({ box }) => overlap(box, boxAt(x, 0.5, size)) > 0.95);
          if (!best) return `${name} ${size.toFixed(3)} wide: ${story.join("; ")}: ${i + 1} has no outline`;
          const before = numbers.get(i);
          if (before !== undefined && before !== best.id) {
            if (!uncertain.has(i) || owner.has(best.id)) return `${name} ${size.toFixed(3)} wide: ${story.join("; ")}: ${i + 1} was ${before}, is ${best.id}`;
            reset = true;
            newIds++;
          }
          uncertain.delete(i);
          owner.set(best.id, i);
          numbers.set(i, best.id);
        }
      }
      if (reset) resets++;
      return "";
    });
    console.log(`Rule 30: ${resets}/${SCENES} stories with new ids, ${newIds} new ids`);
  });
});

describe("something of another kind that passes in front of a thing", () => {
  it("does not leave with its number, also when only one of them is seen for a moment (S2.2)", async () => {
    await always(31, async (random) => {
      const [still, passing] = [thingKind(random), thingKind(random)];
      if (alike(kindOf(still), kindOf(passing))) return undefined;
      const size = random.between(0.12, 0.25);
      const at = { x: random.between(0.35, 0.65), y: random.between(0.35, 0.65) };
      const place = boxAt(at.x, at.y, size);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const story: string[] = [];
      const look = async (rows: Row[]) => {
        scene.whole = random.shuffled(rows);
        const outlines = await eyes.look(square);
        story.push(`[${rows.map((one) => `${kinds[kindOfRow(one)]} ${sureOf(one).toFixed(2)} at ${middle(placeOf(one)).x.toFixed(3)}`).join(", ")}] gives ${outlines.map(({ id, box }) => `${id} at ${middle(box).x.toFixed(3)}`).join(", ")}`);
        return outlines;
      };
      const itself = () => row(still, place, random.between(0.75, 0.9));
      let first: number | undefined;
      for (let i = random.whole(1, 3); i > 0; i--) first = (await look([itself()]))[0]?.id;
      // The other one is nearly in the same place, for up to five pictures. The first may be behind it for up to three of them.
      const hidden = random.chance(0.5);
      for (let i = random.whole(1, hidden ? GAP : 5); i > 0; i--) {
        const other = row(passing, boxAt(at.x + random.between(-0.2, 0.2) * size, at.y, size), random.between(0.75, 0.98));
        await look(hidden ? [other] : [itself(), other]);
      }
      const away = random.one([1, -1]) * random.between(1.1, 1.3) * size;
      const outlines = await look([itself(), row(passing, boxAt(at.x + away, at.y, size), random.between(0.75, 0.98))]);
      const after = outlines.find(({ box }) => overlap(box, place) > 0.6);
      return first !== undefined && after?.id === first ? "" : `${size.toFixed(3)} wide, away ${away.toFixed(3)}: ${story.join("; ")}: it was ${first}, is ${after?.id}`;
    });
  });
});

describe("an animal in the same answer as a person", () => {
  it("counts whatever the person's number is, so nothing there is given as an item (S2.6)", async () => {
    await always(35, async (random) => {
      const [held, animal] = [thingKind(random), random.one(["Dog", "Cat", "Horse", "Wild Bird"] as const)];
      const at = { x: random.between(0.4, 0.6), y: random.between(0.4, 0.6) };
      const [size, sure] = [random.between(0.15, 0.4), random.between(SEEN + 0.02, 0.95)];
      const score = (one: number) => Math.log(one / (1 - one));
      const box = boxAt(at.x, at.y, size);
      const near = { ...box, x: box.x + random.between(-0.03, 0.03) * size };
      // The model's own numbers: one answer that is a person and an animal, and one for the thing.
      const rows = (person: number) => {
        const scores = new Float32Array(2 * kinds.length).fill(-9);
        scores[kindOf("Person")] = score(person);
        scores[kindOf(animal)] = score(sure);
        scores[kinds.length + kindOf(held)] = score(0.9);
        const places = [box, near].flatMap((one) => [middle(one).x, middle(one).y, one.w, one.h]);
        return readRows(scores, places, 2, kinds.length);
      };
      const given = async (person: number) => {
        const eyes = eyesOn({ whole: rows(person), closer: [] });
        return { outlines: (await eyes.look(square)).length, result: (await eyes.tap(square, at)).result };
      };
      const [less, more] = [await given(Math.max(0.01, sure - 0.02)), await given(Math.min(0.97, sure + 0.02))];
      return less.outlines === more.outlines && less.result === more.result ? "" : `${held} on ${animal} ${sure.toFixed(2)}: with a fainter person ${JSON.stringify(less)}, with a surer one ${JSON.stringify(more)}`;
    });
  });
});

describe("something in the very place of a person or an animal", () => {
  it("is never given or asked about, however sure the closer look is of it (S2.6)", async () => {
    await always(39, async (random) => {
      const [held, living] = [thingKind(random), random.one(["Person", "Person", "Dog", "Cat", "Horse", "Wild Bird"] as const)];
      const at = { x: random.between(0.4, 0.6), y: random.between(0.4, 0.6) };
      const size = random.between(0.1, 0.35);
      const box = boxAt(at.x, at.y, size, size * random.between(0.7, 1.4));
      // A phone can fill the hand that holds it, so next to a person only the very same box says that it may be them.
      const beside = (by: number): Box => ({ ...box, x: box.x + random.between(-by, by) * box.w, y: box.y + random.between(-by, by) * box.h });
      const scene: Scene = { at, picture: random.one([camera, square]), closer: [], whole: random.shuffled([row(living, box, random.between(SEEN + 0.02, 0.99)), row(held, beside(living === "Person" ? 0.001 : 0.03), random.between(SEEN + 0.02, 0.99))]) };
      // The closer look is as sure as it likes, and may miss the person or see them too.
      scene.closer = [row(held, beside(0.05), random.between(SEEN + 0.02, 0.99)), ...(random.chance(0.3) ? [row(living, beside(0.05), random.between(0.05, 0.99))] : [])].flatMap((one) => inLook(one, lookOf(scene)));
      const [outlines, answer] = [await boxesOf(scene), await tap(scene)];
      return outlines.length === 0 && ["nothing", "closer"].includes(answer.result) ? "" : `${[scene.whole, scene.closer].map((all) => all.map((one) => `${kinds[kindOfRow(one)]} ${sureOf(one).toFixed(2)} ${Object.values(placeOf(one)).map((n) => n.toFixed(3)).join("/")}`).join(", ")).join(" | closer: ")}: ${outlines.length} outlines, tap ${answer.result}`;
    });
  });
});

describe("what stands in for something else", () => {
  const kindsApart = (random: Random) => {
    const [one, other] = [thingKind(random), thingKind(random)];
    return alike(kindOf(one), kindOf(other)) ? undefined : [one, other] as const;
  };

  it("is the one outline there for a tap in the middle of it (S2.3)", async () => {
    await always(33, async (random) => {
      const names = kindsApart(random);
      if (!names) return undefined;
      const size = random.between(0.12, 0.25);
      const box = boxAt(random.between(0.3, 0.7), 0.5, size);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      if (random.chance(0.5)) {
        // Two answers of one kind for one thing.
        const [w, h] = [random.between(0.5, 1) * size, random.between(0.5, 1) * size];
        scene.whole = [row(names[0], box, random.between(0.7, 0.95)), row(names[0], { x: box.x + random.between(0, size - w), y: box.y + random.between(0, size - h), w, h }, random.between(0.4, 0.95))];
      } else {
        // It is missing just now, and has a faint answer of a kind that is also elsewhere.
        const elsewhere = row(names[1], { ...box, y: 0.05, w: 0.15, h: 0.15 }, 0.9);
        scene.whole = [row(names[0], box, 0.9), elsewhere];
        await eyes.look(square);
        scene.whole = [elsewhere, row(names[1], { ...box, x: box.x + random.between(-0.1, 0.1) * size }, random.between(SEEN, SHOW - 0.01))];
      }
      const there = (await eyes.look(square)).filter((one) => overlap(one.box, box) > 0.1);
      if (there.length !== 1) return undefined;
      const answer = await eyes.tap(square, middle(there[0]!.box));
      if (!("thing" in answer) || answer.thing.id === there[0]!.id) return "";
      return `${names.join(", ")} ${JSON.stringify(scene.whole.map((one) => [kinds[kindOfRow(one)], sureOf(one).toFixed(2), placeOf(one)]))}: outline ${there[0]!.id}, tap ${answer.thing.id}`;
    });
  });

  it("makes the kind uncertain when each look sees something else there (S2.3)", async () => {
    await always(34, async (random) => {
      const names = kindsApart(random);
      if (!names || names.some((name) => isBig(kindOf(name)))) return undefined;
      const size = random.between(0.12, 0.2);
      const at = { x: random.between(0.4, 0.6), y: random.between(0.4, 0.6) };
      const box = boxAt(at.x, at.y, size);
      const other = { ...box, x: box.x + random.between(-0.33, 0.33) * size, y: box.y + random.between(-0.1, 0.1) * size };
      const look = lookOf({ at, picture: square });
      if (overlap(box, other) < 0.5 || !holds(other, at) || !insideLook(box, look) || !insideLook(other, look)) return undefined;
      const [sure, surer] = [random.between(SHOW, 0.95), random.between(SHOW, 0.95)].sort((a, b) => a - b) as [number, number];
      if (sure < surer * 0.75) return undefined;
      const [first, second] = random.shuffled([sure, surer]) as [number, number];
      const scene: Scene = { whole: [row(names[0], box, first)], closer: [...inLook(row(names[1], other, second), look)], at, picture: square };
      const answer = await tap(scene);
      return answer.result === "item" ? `${show(scene)}: ${told(answer)}` : "";
    });
  });
});

describe("a thing that is seen all the time", () => {
  it("keeps its number from one like it that is missing and was heading for its place (S2.2)", async () => {
    let resets = 0;
    let newIds = 0;
    await always(36, async (random) => {
      const name = random.one(["Watch", "Cup", "Bottle", "Sneakers", "Cell Phone"] as const);
      const size = random.between(0.08, 0.14);
      const step = size * random.between(0.5, 1.1);
      const [before, missed] = [random.whole(2, 4), random.whole(1, GAP)];
      const still = 0.7;
      // While it is missing it comes just as far as the other one, or a little less or further.
      const start = still - step * (before - 1 + random.whole(1, missed)) + random.between(-0.15, 0.15) * size;
      if (start < size / 2 || still - (start + step * (before - 1)) < size * 0.8) return undefined;
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const story: string[] = [];
      let first: number | undefined;
      const approaching: number[] = [];
      const used = new Set<number>();
      let reset = false;
      for (let look = 0; look < before + missed; look++) {
        const x = still + random.between(-0.03, 0.03) * size;
        const other = start + look * step + random.between(-0.03, 0.03) * size;
        const there = look < before ? [other, x] : [x];
        scene.whole = random.shuffled(there.map((at) => row(name, boxAt(at, 0.5, size), random.between(0.85, 0.95))));
        const outlines = await eyes.look(square);
        const id = outlines.filter(({ box }) => overlap(box, boxAt(x, 0.5, size)) > 0.9).map((one) => one.id);
        story.push(`${there.map((at) => at.toFixed(3)).join(", ")} gives ${outlines.map((one) => `${one.id} at ${middle(one.box).x.toFixed(3)}`).join(", ")}`);
        // Project only from actual sightings before the omission. The moving
        // thing could have stopped on any of the intervening looks.
        if (look < before) approaching.push(other);
        const last = approaching.at(-1)!;
        const stepSeen = last - approaching.at(-2)!;
        const fits = look >= before && Array.from({ length: look - before + 2 }, (_, k) =>
          Math.abs(last + stepSeen * k - x) <= size * 0.06 * (1 + k)).some(Boolean);
        if (id[0] !== undefined && first !== undefined && id[0] !== first && fits && !used.has(id[0])) {
          first = id[0];
          newIds++;
          reset = true;
        }
        for (const one of outlines) used.add(one.id);
        first ??= id[0];
        if (first === undefined || !id.includes(first)) return `${name} ${size.toFixed(3)} wide: ${story.join("; ")}: the still one was ${first}, is ${id.join()}`;
      }
      if (reset) resets++;
      return "";
    });
    console.log(`Rule 36: ${resets}/${SCENES} stories with new ids, ${newIds} new ids`);
  });
});

describe("a row of the same things that is out of sight for a moment", () => {
  it("keeps its numbers wherever it stopped on its way (S2.2)", async () => {
    await always(38, async (random) => {
      const name = random.one(["Watch", "Cup", "Bottle", "Sneakers", "Cell Phone"] as const);
      const size = random.between(0.08, 0.12);
      const apart = size * random.between(1.05, 1.9);
      const many = random.whole(2, 4);
      const step = size * random.between(0.2, 1) * random.one([-1, 1]);
      const [before, missed] = [random.whole(2, 4), random.whole(1, GAP)];
      // It moves on for none, some or all of the pictures in which nothing is seen, and then stands still.
      const stop = before - 1 + random.whole(0, missed);
      const first = random.between(0.1, 0.9);
      const at = (i: number, look: number) => first + i * apart + step * Math.min(look, stop);
      const all = Array.from({ length: many }, (_, i) => i);
      if (![0, stop].every((look) => all.every((i) => at(i, look) > size / 2 && at(i, look) < 1 - size / 2))) return undefined;
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const story: string[] = [];
      const ids: (number | undefined)[] = [];
      for (let look = 0; look < before + missed + 2; look++) {
        const there = look < before || look >= before + missed;
        const places = all.map((i) => at(i, look) + random.between(-0.02, 0.02) * size);
        scene.whole = there ? random.shuffled(places.map((x) => row(name, boxAt(x, 0.5, size), random.between(0.85, 0.95)))) : [];
        const outlines = await eyes.look(square);
        story.push(there ? `${places.map((x) => x.toFixed(3)).join(", ")} gives ${outlines.map((one) => `${one.id} at ${middle(one.box).x.toFixed(3)}`).join(", ")}` : "nothing");
        if (!there) continue;
        for (const i of all) {
          const id = [...outlines].sort((a, b) => Math.abs(middle(a.box).x - places[i]!) - Math.abs(middle(b.box).x - places[i]!))[0]?.id;
          ids[i] ??= id;
          if (id === undefined || ids[i] !== id) return `${name} ${size.toFixed(3)} wide: ${story.join("; ")}: number ${i + 1} was ${ids[i]}, is ${id}`;
        }
      }
      return "";
    });
  });
});

describe("two of a kind that change places in one step", () => {
  it("keep their numbers whatever others beside them do (S2.2)", async () => {
    await always(40, async (random) => {
      const names = random.shuffled(["Watch", "Cup", "Bottle", "Sneakers", "Cell Phone"] as const);
      const size = random.between(0.07, 0.1);
      const before = random.whole(2, 4);
      const exact = random.chance(0.5);
      // Two that come together by half their distance in each picture, so in one step each stands where the other was.
      const centre = random.between(0.4, 0.6);
      const at = (side: number, look: number) => centre + side * size * (before - 0.5 - look);
      // Others below them stand still, move on, or stop just then. They start once it is known how the two move: when most
      // things move the same way in the first step, the camera may have moved as well.
      const others = Array.from({ length: random.whole(0, 3) }, (_, i) => {
        const [speed, stop] = [random.one([0, 0.5, 1, -1]) * size, random.one([before - 2, before - 1, before, 99])];
        return { name: random.chance(0.3) ? names[0]! : names[1 + i]!, speed, x: (look: number) => 0.2 + i * 0.3 + speed * Math.max(0, Math.min(look, stop) - 1) };
      });
      // For the same reason the others do not all move the same way.
      if (others.length > 1 && others[0]!.speed !== 0 && others.every(({ speed }) => speed === others[0]!.speed)) return undefined;
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const story: string[] = [];
      let first: number[] = [];
      for (let look = 0; look < before + 2; look++) {
        const shake = () => (exact ? 0 : random.between(-0.01, 0.01) * size);
        const pair = [-1, 1].map((side) => at(side, look) + shake());
        const rest = others.map((other) => ({ name: other.name, x: other.x(look) + shake() }));
        if (rest.some(({ x }) => x < size / 2 || x > 1 - size / 2)) return undefined;
        const sure = () => (exact ? 0.9 : random.between(0.85, 0.95));
        scene.whole = random.shuffled([...pair.map((x) => row(names[0]!, boxAt(x, 0.3, size), sure())), ...rest.map(({ name, x }) => row(name, boxAt(x, 0.7, size), sure()))]);
        const outlines = await eyes.look(square);
        const ids = pair.map((x) => outlines.filter(({ box }) => middle(box).y < 0.5).sort((a, b) => Math.abs(middle(a.box).x - x) - Math.abs(middle(b.box).x - x))[0]?.id ?? 0);
        story.push(`${pair.map((x) => x.toFixed(3)).join(", ")} and ${rest.map(({ name, x }) => `${name} ${x.toFixed(3)}`).join(", ")} gives ${ids.join(", ")}`);
        if (!first.length) first = ids;
        if (ids.some((id, i) => id !== first[i])) return `${names[0]} ${size.toFixed(3)} wide: ${story.join("; ")}`;
      }
      return "";
    });
  });
});

describe("a thing that is only seen faintly", () => {
  it("is known as another one, so it never gets the number of one like it that is missing (S2.2)", async () => {
    await always(37, async (random) => {
      const name = random.one(["Watch", "Cup", "Bottle", "Sneakers", "Cell Phone"] as const);
      const size = random.between(0.08, 0.14);
      const left = random.between(0.15, 0.3);
      const right = left + size * random.between(1.1, 3.2);
      const drift = { x: random.between(-0.15, 0.15) * size, y: random.between(-0.15, 0.15) * size };
      const [before, missed] = [random.whole(1, 3), random.whole(1, GAP)];
      const clear = random.whole(before, before + missed);
      const scene = { whole: [] as Row[], closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const story: string[] = [];
      const ids = { left: new Set<number>(), right: new Set<number>() };
      for (let look = 0; look <= before + missed; look++) {
        const [a, b] = [left, right].map((x) => boxAt(x + drift.x * look, 0.5 + drift.y * look, size)) as [Box, Box];
        const there = look < before || look === before + missed;
        const sure = look < clear ? random.between(0.31, 0.36) : random.between(0.85, 0.95);
        const at = (box: Box, how: number) => row(name, boxAt(middle(box).x, middle(box).y, size), how);
        scene.whole = random.shuffled([...(there ? [at(a, random.between(0.85, 0.95))] : []), at(b, sure)]);
        const outlines = await eyes.look(square);
        for (const { id, box } of outlines) (overlap(box, a) > overlap(box, b) ? ids.left : ids.right).add(id);
        story.push(`${there ? middle(a).x.toFixed(3) : "-"}, ${middle(b).x.toFixed(3)} at ${sure.toFixed(2)} gives ${outlines.map((one) => `${one.id} at ${middle(one.box).x.toFixed(3)}`).join(", ")}`);
      }
      return ids.left.size === 1 && ids.right.size === 1 && ![...ids.left].some((id) => ids.right.has(id)) ? "" : `${name} ${size.toFixed(3)} wide: ${story.join("; ")}`;
    });
  });
});

describe("unlike things that change places", () => {
  it("never take each other's numbers, however fast (S2.2)", async () => {
    await always(24, async (random) => {
      const names = Array.from({ length: random.whole(2, 4) }, () => thingKind(random));
      if (names.some((name, i) => names.some((other, j) => i < j && alike(kindOf(name), kindOf(other))))) return undefined;
      const size = random.between(0.1, 0.2);
      const spots = random.shuffled([0.15, 0.38, 0.62, 0.85]).slice(0, names.length);
      const after = random.shuffled(spots);
      const picture = (at: number[]) => names.map((name, i) => row(name, boxAt(at[i]!, 0.5, size, size), 0.9));
      const scene = { whole: picture(spots), closer: [] as Row[] };
      const eyes = eyesOn(scene);
      const kindAt = (at: number[], { box }: { box: Box }) => names[at.findIndex((x) => holds(box, { x, y: 0.5 }))];
      const before = new Map((await eyes.look(camera)).map((one) => [one.id, kindAt(spots, one)]));
      // In between, up to three pictures may have nothing or only some of them. Those seen there are still where they were.
      const missed = random.chance(0.5) ? random.whole(1, GAP) : 0;
      for (let i = 0; i < missed; i++) {
        scene.whole = random.chance(0.5) ? [] : picture(spots).filter(() => random.chance(0.5));
        await eyes.look(camera);
      }
      scene.whole = picture(after);
      for (const one of await eyes.look(camera)) {
        const [was, is] = [before.get(one.id), kindAt(after, one)];
        if (was && is && was !== is) return `${names.join(", ")} at ${spots.join()}, ${missed} missed, then ${after.join()}: ${one.id} was ${was}, is ${is}`;
      }
      return "";
    });
  });
});

describe("when two paths can reach the only outline (S2.2)", () => {
  function watches(width: number) {
    const scene = { whole: [] as Row[], closer: [] as Row[] };
    const eyes = eyesOn(scene);
    return {
      async look(xs: number[], scores: number[] = []) {
        scene.whole = xs.map((x, j) => row("Watch", boxAt(x, 0.5, width), scores[j] ?? 0.9));
        const boxes = await eyes.look(square);
        return xs.map(x => boxes.find(one => Math.abs(middle(one.box).x - x) < width * 0.05)?.id);
      },
      async tap(x: number) {
        const answer = await eyes.tap(square, { x, y: 0.5 });
        return "thing" in answer ? answer.thing.id : undefined;
      },
    };
  }

  it("retires both numbers when the moving watch reaches the still one after two misses", async () => {
    const { look, tap } = watches(0.125);
    for (const x of [0.125, 0.25, 0.375]) expect(await look([x, 0.625])).toEqual([1, 2]);
    expect(await look([0.625])).toEqual([2]);
    expect(await look([0.625], [0.91])).toEqual([3]);
    expect(await tap(0.625)).toBe(3);
    expect(await look([0.375, 0.625])).toEqual([4, 3]);
  });

  it("remembers a 35% neighbour as a separate watch through three misses", async () => {
    const { look } = watches(0.1);
    for (let i = 0; i < 2; i++) expect(await look([0.25, 0.53], [0.9, 0.35])).toEqual([1, undefined]);
    for (let i = 0; i < 2; i++) expect(await look([0.53], [0.35])).toEqual([undefined]);
    expect(await look([0.53])).toEqual([2]);
    expect(await look([0.25, 0.53])).toEqual([1, 2]);
  });

  it("keeps both numbers when the whole row stops during an empty look", async () => {
    const { look } = watches(0.1);
    expect(await look([0.1, 0.26])).toEqual([1, 2]);
    expect(await look([0.18, 0.34])).toEqual([1, 2]);
    await look([]);
    for (let i = 0; i < 2; i++) expect(await look([0.18, 0.34])).toEqual([1, 2]);
  });

  it("excludes a watch in the exact box of a person even on a closer look", async () => {
    const at = { x: 0.5, y: 0.5 };
    const box = boxAt(at.x, at.y, 0.2);
    const watch = row("Watch", box, 0.9);
    const eyes = eyesOn({ whole: [row("Person", box, 0.99), watch], closer: inLook(watch, lookOf({ at, picture: square })) });
    expect(await eyes.choose(square)).toEqual([]);
    expect(await eyes.tap(square, at)).toEqual({ result: "nothing" });
  });

  it("follows a crossing cup through a tap even when a watch stops", async () => {
    const scene = { whole: [] as Row[], closer: [] as Row[] };
    const eyes = eyesOn(scene);
    let first: number | undefined;
    for (const x of [0.1875, 0.3125, 0.4375, 0.5625, 0.6875]) {
      scene.whole = [row("Cup", boxAt(x, 0.3, 0.125)), row("Cup", boxAt(1 - x, 0.3, 0.125)),
        row("Watch", boxAt(x < 0.4375 ? 0.25 : 0.375, 0.7, 0.125))];
      const boxes = await eyes.look(square);
      first ??= boxes.find(one => middle(one.box).x === x)?.id;
      expect(first).toBeDefined();
      expect(boxes.find(one => one.id === first)?.box.x).toBeCloseTo(x - 0.0625);
      const answer = await eyes.tap(square, { x, y: 0.3 });
      expect("thing" in answer && answer.thing.id).toBe(first);
    }
  });

  it("keeps an outline but neither old price when .41 fits a stop or one more step", async () => {
    const { look, tap } = watches(0.1);
    for (const x of [0.1, 0.2, 0.3]) expect(await look([x, x + 0.11])).toEqual([1, 2]);
    expect(await look([0.41])).toEqual([3]);
    expect(await tap(0.41)).toBe(3);
    for (let i = 0; i < 2; i++) expect(await look([0.3, 0.41])).toEqual([4, 3]);
  });
});

describe("ownership through one to three misses (S2.2)", () => {
  for (const [seed, motion] of [[41, "steady"], [42, "still"], [43, "stop"], [44, "cross"]] as const) {
    it(`never transfers a number when things of one kind ${motion}`, async () => {
      let resets = 0;
      let newIds = 0;
      await always(seed, async random => {
        const width = random.between(0.045, 0.065);
        const crossing = motion === "cross";
        const n = crossing ? 2 : random.whole(2, 4);
        const gap = random.whole(1, GAP);
        const missing = random.whole(0, n - 1);
        const spacing = width * random.between(1.05, 1.9);
        const speed = width * (motion === "still" ? 0 : random.between(crossing ? 0.65 : 0.15, 1.1)) * random.one([-1, 1]);
        const stop = motion === "stop" ? random.whole(2, 2 + gap) : Infinity;
        const meet = random.between(2.35, 2.65 + gap - 1);
        const labels = Array.from({ length: n }, (_, i) => i);
        const frames = Array.from({ length: gap + 5 }, (_, k) => {
          const shake = random.between(-0.01, 0.01) * width;
          return labels.map(i => 0.5 + shake + (crossing
            ? (i ? -1 : 1) * speed * (k - meet)
            : (i - (n - 1) / 2) * spacing + speed * (Math.min(k, stop) - 3)));
        });
        const { follow } = startFollowing();
        const owner = new Map<number, number>();
        const previous = new Map<number, number>();
        const disputed = new Set<number>();
        const story: string[] = [];
        const name = random.one(["Cup", "Watch", "Bottle"] as const);
        let changed = 0;
        for (const [k, xs] of frames.entries()) {
          const partial = k >= 3 && k < 3 + gap;
          const visible = labels.filter(i => !partial || i !== missing);
          if (partial) {
            // Enumerate complete competing histories from the last full
            // frame using the true positions and every possible stopping time.
            for (const absent of visible) {
              const others = labels.filter(i => i !== absent);
              for (let steps = 0; steps <= k - 2; steps++) {
                const fits = others.every((i, j) => {
                  const predicted = frames[2]![i]! + steps * (frames[2]![i]! - frames[1]![i]!);
                  return Math.abs(predicted - xs[visible[j]!]!) <= width * 0.06 * (1 + steps);
                });
                if (fits) others.forEach((i, j) => {
                  const actual = visible[j]!;
                  if (i !== actual) { disputed.add(actual); disputed.add(i); }
                });
              }
            }
          }
          const boxes = follow(random.shuffled(visible.map(i => seen(name, boxAt(xs[i]!, 0.5, width), random.between(0.8, 0.98)))));
          story.push(visible.map(i => `${i}@${xs[i]!.toFixed(4)}`).join(",") + " gives " +
            boxes.map(b => `${b.id}@${middle(b.box).x.toFixed(4)}`).join(","));
          for (const i of visible) {
            const id = boxes.find(b => Math.abs(middle(b.box).x - xs[i]!) <= width * 0.05)?.id;
            if (!id || (owner.has(id) && owner.get(id) !== i)) return `missing or transferred: ${story.join("; ")}`;
            if (previous.has(i) && previous.get(i) !== id) {
              if (!disputed.has(i) || owner.has(id)) return `unjustified reset: ${story.join("; ")}`;
              changed++;
            }
            disputed.delete(i);
            owner.set(id, i);
            previous.set(i, id);
          }
        }
        if (changed) resets++;
        newIds += changed;
        return "";
      });
      console.log(`Round 2 ${motion}: ${resets}/${SCENES} stories with new ids, ${newIds} new ids`);
      if (motion === "steady" || motion === "still") expect(resets).toBeLessThan(SCENES / 100);
    });
  }
});

describe("independent detection errors in a moving row (S2.2)", () => {
  for (const [seed, motion] of [[45, "steady"], [46, "still"], [47, "uneven"]] as const) {
    it(`keeps each id on one thing through misses with ${motion} motion`, async () => {
      let resets = 0, changes = 0;
      await always(seed, async random => {
        const { follow } = startFollowing();
        const size = random.between(0.04, 0.055);
        const labels = Array.from({ length: random.whole(2, 4) }, (_, i) => i);
        const spacing = size * random.between(1.05, 1.9);
        const gap = random.whole(1, GAP);
        const missing = random.one(labels);
        const direction = random.one([-1, 1]);
        const vertical = random.chance(0.5);
        const speed = motion === "still" ? 0 : random.between(0.15, 1);
        const stop = random.whole(3, 3 + gap);
        const owner = new Map<number, number>();
        const last = new Map<number, number>();
        const story: string[] = [];
        let shift = 0, changed = 0;
        for (let k = 0; k < gap + 5; k++) {
          // A separate draw per coordinate, per detection and per picture.
          const jitter = () => random.between(-0.03, 0.03) * size;
          const step = motion !== "uneven" || k < 3 ? speed : k >= stop ? 0 : random.between(0, 1);
          if (k) shift += step * size * direction;
          const visible = labels.filter(i => i !== missing || k < 3 || k >= 3 + gap);
          const frame = visible.map(i => {
            const along = 0.5 - direction * 3 * size + (i - (labels.length - 1) / 2) * spacing + shift + jitter();
            const across = 0.5 + jitter();
            return seen("Watch", boxAt(vertical ? across : along, vertical ? along : across, size), random.between(0.8, 0.98));
          });
          const outlines = follow(random.shuffled(frame));
          const hits = frame.map(one => {
            const at = middle(one.box);
            const id = outlines.find(b => Math.hypot(middle(b.box).x - at.x, middle(b.box).y - at.y) < size * 0.08)?.id;
            return { at, id };
          });
          story.push(hits.map(({ at, id }, j) => `${visible[j]}@${at.x.toFixed(4)}/${at.y.toFixed(4)}=${id}`).join(" "));
          for (const [j, i] of visible.entries()) {
            const { id } = hits[j]!;
            if (!id || (owner.has(id) && owner.get(id) !== i)) return `${size.toFixed(4)} wide: ${story.join("; ")}`;
            if (last.has(i) && last.get(i) !== id) changed++;
            owner.set(id, i);
            last.set(i, id);
          }
        }
        if (changed) resets++;
        changes += changed;
        return "";
      });
      console.log(`Round 2b ${motion}: ${resets}/${SCENES} stories with new ids, ${changes} new ids`);
      if (motion !== "uneven") expect(resets).toBeLessThan(SCENES / 100);
    });
  }
});

describe("whole journeys with pauses and restarts (S2.2)", () => {
  it("keeps every number, including replacements, on its first owner", async () => {
    let resets = 0, changes = 0;
    await always(48, async random => {
      const labels = Array.from({ length: random.whole(2, 4) }, (_, i) => i);
      const size = random.between(0.03, 0.042);
      const nearSlot = random.chance(0.5);
      const spacing = random.between(1.02, nearSlot ? 1.12 : 2);
      const direction = random.one([-1, 1]);
      const vertical = random.chance(0.5);
      const noise = random.one([0, 0.03]);
      const jitter = () => random.between(-noise, noise) * size;
      let speed = nearSlot ? Math.min(1.1, spacing + random.between(-0.08, 0.02)) : random.between(0.15, 1);
      const steps = [0, speed, speed];
      const gaps: { label: number; start: number; end: number }[] = [];
      const pauses = random.whole(1, 2);
      for (let p = 0; p < pauses; p++) {
        const pause = steps.length;
        const duration = random.whole(1, 3);
        const resume = pause + duration;
        const missed = random.shuffled(labels).slice(0, random.whole(1, 2));
        for (const label of missed) {
          const start = random.whole(pause - (p ? 0 : 1), resume);
          gaps.push({ label, start, end: start + random.whole(1, GAP) });
        }
        for (let k = pause; k < resume; k++) steps.push(0);
        if (random.chance(0.5)) speed *= random.between(0.1, 1);
        // Follow through the return of every member, including after the final restart.
        const end = Math.max(resume + 1, ...gaps.map(g => g.end)) + random.whole(1, 2);
        while (steps.length < end) steps.push(speed);
      }

      const { follow } = startFollowing();
      const owner = new Map<number, number>();
      const last = new Map<number, number>();
      const story: string[] = [];
      let along = -steps.reduce((a, b) => a + b) / 2, changed = 0;
      for (const [k, step] of steps.entries()) {
        along += step;
        const visible = labels.filter(i => !gaps.some(g => g.label === i && k >= g.start && k < g.end));
        const frame = visible.map(i => {
          const x = 0.5 + (direction * along + (i - (labels.length - 1) / 2) * spacing) * size + jitter();
          const y = 0.5 + jitter();
          return seen("Watch", boxAt(vertical ? y : x, vertical ? x : y, size), random.between(0.8, 0.98));
        });
        const outlines = follow(random.shuffled(frame));
        const hits = frame.map(one => {
          const at = middle(one.box);
          return outlines.find(b => Math.hypot(middle(b.box).x - at.x, middle(b.box).y - at.y) < size * 0.08)?.id;
        });
        story.push(visible.map((i, j) => `${i}@${(direction * along + i * spacing).toFixed(3)}=${hits[j]}`).join(" "));
        for (const [j, i] of visible.entries()) {
          const id = hits[j];
          if (!id || (owner.has(id) && owner.get(id) !== i)) return `noise ${noise}: ${story.join("; ")}`;
          if (last.has(i) && last.get(i) !== id) changed++;
          last.set(i, id);
          owner.set(id, i);
        }
      }
      if (changed) resets++;
      changes += changed;
      return "";
    });
    console.log(`Round 2c journeys: ${resets}/${SCENES} stories with new ids, ${changes} new ids`);
  });
});

// Keep the seed and draw order of normal.mjs so a single failure can be replayed.
function phoneStory(seed: number, noise: number | "3%") {
  const { whole, between, chance } = randomFrom(Math.imul(seed, 2654435761));
  const n = whole(3, 5), w = between(0.07, 0.09), h = between(0.07, 0.09);
  const gap = between(0.12, 0.18), off = chance(0.3) ? between(-0.02, 0.02) : 0;
  const speed = between(0.015, 0.045) * (chance(0.5) ? -1 : 1);
  const motion = ["steady", "pause", "turn", "shake"][seed % 4];
  const at = whole(3, 6), duration = whole(1, 3), missAt = whole(2, 8), misses = whole(1, GAP);
  const labels = Array.from({ length: n }, (_, i) => i);
  const missing = labels.slice().sort(() => between(-0.5, 0.5)).slice(0, whole(1, 2));
  const error = (side: number) => {
    const bound = noise === "3%" ? 0.03 * side : noise;
    return between(-bound, bound);
  };
  const { follow } = startFollowing();
  const owner = new Map<number, number>(), last = new Map<number, number>();
  let pan = speed > 0 ? 0.1 : 0.9 - gap * (n - 1);
  let changes = 0;
  for (let t = 0; t < 12; t++) {
    const stopped = (motion === "pause" || motion === "shake") && t >= at && t < at + duration;
    if (t && !stopped) pan += motion === "turn" && t >= at ? -speed : speed;
    const shake = () => motion === "shake" ? between(-0.004, 0.004) : 0;
    const sx = shake(), sy = shake();
    const visible = [];
    for (const i of labels) {
      if (t >= missAt && t < missAt + misses && missing.includes(i)) continue;
      const x = pan + i * gap + sx + error(w), y = 0.5 + (i % 2) * off + sy + error(h);
      if (x > w / 2 && x < 1 - w / 2) visible.push({ i, x, y });
    }
    const outlines = follow(visible.map(p => seen("Watch", boxAt(p.x, p.y, w, h))));
    for (const { i, x, y } of visible) {
      let id, nearest = 0.03;
      for (const outline of outlines) {
        const centre = middle(outline.box);
        const d = Math.hypot(centre.x - x, centre.y - y);
        if (d < nearest) { nearest = d; id = outline.id; }
      }
      if (!id || (owner.has(id) && owner.get(id) !== i)) {
        return { changes, fault: `seed ${seed} ${motion} noise ${noise} frame ${t}: watch ${i} at ${x} got ${id}, first owner ${id && owner.get(id)}` };
      }
      if (last.has(i) && last.get(i) !== id) changes++;
      owner.set(id, i);
      last.set(i, id);
    }
  }
  return { changes, fault: "" };
}

describe("stationary watches seen by a moving phone (S2.2)", () => {
  const errors = [0, 0.002, 0.0008, 0.0025, "3%"] as const;
  const batch = SCENES / 2;
  for (const start of [1, batch + 1]) {
    it(`keeps ids through pans, pauses, turns and shake (stories ${start}–${start + batch - 1})`, () => {
      const offset = Number(process.env.VISION_SEED_OFFSET ?? 0);
      const faults = [];
      let resets = 0, changes = 0;
      for (let i = start; i < start + batch; i++) {
        const seed = offset + i;
        const story = phoneStory(seed, errors[seed % errors.length]!);
        if (story.fault) faults.push(story.fault);
        if (story.changes) resets++;
        changes += story.changes;
      }
      console.log(`Moving phone: ${faults.length} faults, ${resets}/${batch} stories with new ids, ${changes} new ids`);
      expect(faults).toEqual([]);
      expect(resets).toBeLessThan(batch / 100);
    });
  }
});
