import { describe, expect, it } from "vitest";
import { openEyes, type Models } from "@/vision/eyes";
import { GAP, startFollowing } from "@/vision/follow";
import { canBeHeld, categoryOf, isBig, isNever, isPortable, kinds, PERSON } from "@/vision/kinds";
import { FAINT, holds, isClear, isShown, middle, overlap, settle, type Box, type Point, type Row, type Seen } from "@/vision/things";
import { boxAt, row, seen, type KindName } from "./helpers";

type Picture = { width: number; height: number; part?: Box };
const camera: Picture = { width: 1280, height: 720 };

function eyesOn(whole: Row[], closer: Row[] = []) {
  const scene = { whole, closer, askedCloser: false, look: undefined as Box | undefined };
  const models: Models<Picture> = {
    find: async (_, part) => {
      if (part.w === 1 && part.h === 1) return scene.whole;
      scene.askedCloser = true;
      scene.look = part;
      return scene.closer;
    },
    print: async () => [1, 2, 3],
    cut: async (picture, part) => ({ ...picture, part }),
  };
  return { ...openEyes(models), scene };
}

/** Deterministic PRNG (mulberry32). */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pickOne = <T,>(rng: () => number, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
const randBetween = (rng: () => number, lo: number, hi: number) => lo + rng() * (hi - lo);
const area = (b: Box) => b.w * b.h;
const score = (sure: number) => Math.log(sure / (1 - sure));

// Representative pool spanning every group (living, paper, flat, sign, surface, big, fixed, portable categories, other).
const SAMPLE_KINDS: KindName[] = [
  "Person", "Cat", "Dog", "Wild Bird", "Horse", "Notepaper",
  "Watch", "Cell Phone", "Laptop", "Tablet", "Keyboard", "Head Phone", "Camera", "Sneakers",
  "Cup", "Bottle", "Hat", "Glasses", "Backpack", "Ring", "Umbrella",
  "Car", "SUV",
  "Book", "Folder", "Poker Card", "Traffic Sign", "Stop Sign",
  "Desk", "Bed", "Couch", "Coffee Table",
  "Chair", "Refrigerator", "Monitor/TV", "Bicycle",
  "Trash bin Can", "Fire Hydrant", "Street Lights",
];

function randomBox(rng: () => number): Box {
  const w = randBetween(rng, 0.08, 0.85);
  const h = randBetween(rng, 0.08, 0.85);
  const x = randBetween(rng, 0, 1 - w);
  const y = randBetween(rng, 0, 1 - h);
  return { x, y, w, h };
}

function randomRow(rng: () => number, pool: readonly KindName[] = SAMPLE_KINDS): Row {
  const name = pickOne(rng, pool);
  const sure = randBetween(rng, FAINT, 0.99);
  const b = randomBox(rng);
  // Sometimes add a second guess of a different kind.
  const withAlso = rng() < 0.35;
  const alsoName = withAlso ? pickOne(rng, pool) : undefined;
  const alsoSure = withAlso ? randBetween(rng, FAINT, sure) : 0;
  return alsoName && alsoName !== name ? row(name, b, sure, [alsoName, alsoSure]) : row(name, b, sure);
}

function randomRows(rng: () => number, min = 1, max = 5, pool: readonly KindName[] = SAMPLE_KINDS): Row[] {
  const n = min + Math.floor(rng() * (max - min + 1));
  return Array.from({ length: n }, () => randomRow(rng, pool));
}

function randomTap(rng: () => number): Point {
  return { x: randBetween(rng, 0.05, 0.95), y: randBetween(rng, 0.05, 0.95) };
}

function fmtBox(b: Box): string {
  return `{x:${b.x.toFixed(3)},y:${b.y.toFixed(3)},w:${b.w.toFixed(3)},h:${b.h.toFixed(3)}}`;
}

function fmtRow(r: Row): string {
  const t = `${kinds[r.thing.kind]}@${(1 / (1 + Math.exp(-r.thing.score))).toFixed(2)}`;
  const n = r.never.score > -5 ? `/${kinds[r.never.kind]}@${(1 / (1 + Math.exp(-r.never.score))).toFixed(2)}` : "";
  return `${t}${n}@${fmtBox({ x: r.box[1] - r.box[3] / 2, y: r.box[2] - r.box[4] / 2, w: r.box[3], h: r.box[4] })}`;
}

function fmtScene(seed: number, whole: Row[], closer: Row[], at: Point, got: unknown): string {
  return `seed=${seed} at=(${at.x.toFixed(3)},${at.y.toFixed(3)}) whole=[${whole.map(fmtRow).join(", ")}] closer=[${closer.map(fmtRow).join(", ")}] got=${JSON.stringify(got)}`;
}

/** Exact same `around` + `onPixels` used by openEyes. */
function closerWindow(at: Point, pic: Picture): Box {
  const side = Math.min(pic.width, pic.height) / 2;
  const w = side / pic.width;
  const h = side / pic.height;
  const fit = (m: number, s: number) => Math.min(1 - s, Math.max(0, m - s / 2));
  const part = { x: fit(at.x, w), y: fit(at.y, h), w, h };
  const down = (share: number, size: number) => Math.min(size - 1, Math.floor(share * size + 1e-6));
  const up = (share: number, size: number) => Math.min(size, Math.ceil(share * size - 1e-6));
  const x = down(part.x, pic.width);
  const y = down(part.y, pic.height);
  return { x: x / pic.width, y: y / pic.height, w: Math.max(1, up(part.x + part.w, pic.width) - x) / pic.width, h: Math.max(1, up(part.y + part.h, pic.height) - y) / pic.height };
}

function inWhole(one: Seen, look: Box): Seen {
  return { ...one, box: { x: look.x + one.box.x * look.w, y: look.y + one.box.y * look.h, w: one.box.w * look.w, h: one.box.h * look.h } };
}

function shuffle<T>(rng: () => number, items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

describe("known faults", () => {
  it("1. a pet that only the closer look sees faintly gives nothing or closer, never the chair", async () => {
    const eyes = eyesOn([row("Chair", boxAt(0.5, 0.5, 0.8), 0.9)], [row("Cat", boxAt(0.5, 0.5, 0.5), 0.28)]);
    const tap = await eyes.tap(camera, { x: 0.5, y: 0.5 });
    expect(["nothing", "closer"]).toContain(tap.result);
  });

  it("2. two watches seen only by closer looks get different numbers after an empty look", async () => {
    const eyes = eyesOn([], []);
    const at1 = { x: 0.4, y: 0.5 };
    const at2 = { x: 0.51, y: 0.5 };
    // Closer look places a 0.1-wide watch centered at the tap (0.1/0.28125 ≈ 0.3556 of closer width).
    const watchInCloser = (at: Point, target: Point, wWhole = 0.1): Row => {
      const look = closerWindow(at, camera);
      const bx = (target.x - look.x) / look.w;
      const by = (target.y - look.y) / look.h;
      const bw = wWhole / look.w;
      const bh = wWhole / look.h;
      return row("Watch", boxAt(bx, by, bw, bh), 0.9);
    };

    eyes.scene.closer = [watchInCloser(at1, at1)];
    const first = await eyes.tap(camera, at1);
    expect(first.result).toBe("item");
    if (!("thing" in first)) throw new Error("expected item");

    // One look without any detection.
    eyes.scene.whole = [];
    expect(await eyes.look(camera)).toEqual([]);

    // Now tap both watches.
    eyes.scene.closer = [watchInCloser(at1, at1)];
    const again1 = await eyes.tap(camera, at1);
    eyes.scene.closer = [watchInCloser(at2, at2)];
    const second = await eyes.tap(camera, at2);

    expect(again1.result).toBe("item");
    expect(second.result).toBe("item");
    if (!("thing" in again1) || !("thing" in second)) throw new Error("expected items");
    expect(second.thing.id).not.toBe(again1.thing.id);
    expect(second.thing.id).not.toBe(first.thing.id);
  });

  it("3. a watch box disappears at once when the next look sees only a person in the same box", async () => {
    const place = boxAt(0.5, 0.5, 0.25);
    const eyes = eyesOn([row("Watch", place, 0.9)]);
    expect(await eyes.look(camera)).toHaveLength(1);
    eyes.scene.whole = [row("Person", place, 0.9)];
    expect(await eyes.look(camera)).toEqual([]);
  });

  it("4. a clear book on a person seen only in the closer look gives ask, never item", async () => {
    const at = { x: 0.5, y: 0.5 };
    const person = row("Person", boxAt(0.5, 0.5, 0.8), 0.9);
    const book = row("Book", boxAt(0.5, 0.5, 0.35), 0.9);
    const tap = await eyesOn([person], [book]).tap(camera, at);
    expect(tap.result).toBe("ask");
  });
});

const SCENES = 5000;

describe("random scene rules", () => {
  it("R1 (S2.6): never returns a person/animal/paper, and respects nevers under the finger in either look", async () => {
    const rng = makeRng(1001);
    const failures: string[] = [];
    for (let i = 0; i < SCENES; i++) {
      const whole = randomRows(rng, 1, 5);
      const closer = rng() < 0.7 ? randomRows(rng, 1, 5) : [];
      const at = randomTap(rng);
      const eyes = eyesOn(whole, closer);
      const res = await eyes.tap(camera, at);
      if (res.result !== "item" && res.result !== "ask") continue;

      const wholeSeen = settle(whole, FAINT);
      const look = eyes.scene.look ?? closerWindow(at, camera);
      const spot = { x: (at.x - look.x) / look.w, y: (at.y - look.y) / look.h };
      const closerSeen = settle(closer, FAINT);

      // Must never return a person/animal/paper kind.
      const matched = [
        ...wholeSeen.flatMap((s) => [s, ...(s.also ?? [])]).filter((s) => !isNever(s.kind) && overlap(s.box, res.thing.box) > 0.99),
        ...closerSeen.flatMap((s) => [s, ...(s.also ?? [])]).map((s) => inWhole(s, look)).filter((s) => !isNever(s.kind) && overlap(s.box, res.thing.box) > 0.99),
      ];
      if (!matched.length) {
        failures.push(`R1-kind ${fmtScene(i, whole, closer, at, res.thing)}`);
        continue;
      }

      // Check nevers under the finger in either look that are clear OR the surest thing there in that look.
      const neversIn = (list: Seen[], pt: Point): Seen[] => {
        const here = list.filter((s) => holds(s.box, pt));
        const surest = Math.max(-Infinity, ...here.filter((s) => !isNever(s.kind)).map((s) => s.sure));
        return here.filter((s) => isNever(s.kind) && (isClear(s) || s.sure >= surest));
      };
      const nevers = [
        ...neversIn(wholeSeen, at),
        ...(eyes.scene.askedCloser ? neversIn(closerSeen, spot).map((s) => inWhole(s, look)) : []),
      ];
      if (!nevers.length) continue;

      // Existing test things.test.ts:426 requires returning a clear portable item within SLACK (0.05 of closer look)
      // of the finger when a faint person is under the finger, so allow the same closer-look slack here.
      const slackX = 0.05 * look.w;
      const slackY = 0.05 * look.h;
      const holdsWithSlack = (box: Box) => holds({ x: box.x - slackX, y: box.y - slackY, w: box.w + 2 * slackX, h: box.h + 2 * slackY }, at);
      const valid = matched.some((m) =>
        isPortable(m.kind) &&
        isShown(m) &&
        holdsWithSlack(m.box) &&
        nevers.every((n) => n.kind === PERSON || area(m.box) * 1.5 < area(n.box)),
      );
      if (!valid) {
        failures.push(`R1-never ${fmtScene(i, whole, closer, at, { result: res.result, kind: kinds[matched[0]!.kind], box: fmtBox(res.thing.box) })}`);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R2 (S2.3): two equally near and about-as-small non-never things give closer, or something clearly smaller on top", async () => {
    const rng = makeRng(2002);
    const failures: string[] = [];
    const thingPool: KindName[] = ["Cup", "Bottle", "Watch", "Cell Phone", "Laptop", "Camera", "Hat", "Sneakers", "Keyboard", "Head Phone", "Chair", "Desk"];
    for (let i = 0; i < SCENES; i++) {
      // Build a scene with two non-never clear things equally near the tap and same size, not overlapping much.
      const at = { x: randBetween(rng, 0.3, 0.7), y: randBetween(rng, 0.3, 0.7) };
      const size = randBetween(rng, 0.14, 0.28);
      const bSize = size * randBetween(rng, 0.9, 1.1);
      const maxOffset = Math.min(size, bSize) * 0.48;
      const offset = randBetween(rng, 0.01, maxOffset); // both contain `at`
      const aKind = pickOne(rng, thingPool);
      const bKind = pickOne(rng, thingPool);
      const diag = rng() < 0.5;
      const boxA = diag ? boxAt(at.x - offset, at.y - offset, size) : boxAt(at.x - offset, at.y, size);
      const boxB = diag ? boxAt(at.x + offset, at.y + offset, bSize) : boxAt(at.x + offset, at.y, bSize);
      // Skip if they are nearly the same box (one could be a duplicate/part of the other).
      if (overlap(boxA, boxB) > 0.5) continue;
      // Only test when neither is a big thing containing the other.
      const aBig = isBig(kinds.indexOf(aKind));
      const bBig = isBig(kinds.indexOf(bKind));
      if (aBig !== bBig) continue;

      const whole = [row(aKind, boxA, randBetween(rng, 0.5, 0.95)), row(bKind, boxB, randBetween(rng, 0.5, 0.95))];
      // Optionally add a third clearly smaller thing on top, or random things away/bigger.
      const hasSmall = rng() < 0.35;
      if (hasSmall) {
        const s = size * 0.4;
        whole.push(row(pickOne(rng, ["Watch", "Ring", "Cup"] as const), boxAt(at.x, at.y, s), randBetween(rng, 0.5, 0.95)));
      }
      const closer = rng() < 0.4 ? randomRows(rng, 1, 3, thingPool) : [];
      const eyes = eyesOn(whole, closer);
      const res = await eyes.tap(camera, at);
      if (res.result === "closer" || res.result === "nothing") continue;

      // If it returned an item/ask, it must be clearly smaller than both tied boxes (not either of the two tied boxes).
      const isA = overlap(res.thing.box, boxA) > 0.95;
      const isB = overlap(res.thing.box, boxB) > 0.95;
      const minTiedArea = Math.min(area(boxA), area(boxB));
      if ((isA || isB) || area(res.thing.box) * 1.5 > minTiedArea) {
        failures.push(`R2 ${fmtScene(i, whole, closer, at, { result: res.result, box: fmtBox(res.thing.box) })}`);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R3: the finger is inside the returned box, with a slack of 0.05 of the closer look", async () => {
    const rng = makeRng(3003);
    const failures: string[] = [];
    for (let i = 0; i < SCENES; i++) {
      const whole = randomRows(rng, 0, 5);
      const closer = randomRows(rng, 1, 5);
      const at = randomTap(rng);
      const eyes = eyesOn(whole, closer);
      const res = await eyes.tap(camera, at);
      if (res.result !== "item" && res.result !== "ask") continue;

      const look = closerWindow(at, camera);
      const slackX = 0.05 * look.w;
      const slackY = 0.05 * look.h;
      const expanded: Box = {
        x: res.thing.box.x - slackX,
        y: res.thing.box.y - slackY,
        w: res.thing.box.w + 2 * slackX,
        h: res.thing.box.h + 2 * slackY,
      };
      if (!holds(expanded, at)) {
        failures.push(`R3 ${fmtScene(i, whole, closer, at, { result: res.result, box: fmtBox(res.thing.box) })}`);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R4: unique ids in one look, distinct ids for non-overlapping taps, and matching id for tapping a box", async () => {
    const rng = makeRng(4004);
    const failures: string[] = [];
    const safePool: KindName[] = ["Watch", "Cell Phone", "Laptop", "Camera", "Cup", "Bottle", "Keyboard", "Head Phone", "Sneakers", "Hat"];

    for (let i = 0; i < SCENES; i++) {
      const eyes = eyesOn([], []);
      // First, a look with 2 to 5 things.
      const whole = randomRows(rng, 2, 5, safePool);
      eyes.scene.whole = whole;
      const shown = await eyes.look(camera);
      const ids = shown.map((t) => t.id);
      if (new Set(ids).size !== ids.length) {
        failures.push(`R4-dup-look seed=${i} ids=${JSON.stringify(ids)}`);
        if (failures.length >= 10) break;
        continue;
      }

      // Tap a box from the last look (when no smaller thing sits on top of it).
      if (shown.length > 0 && rng() < 0.5) {
        const chosen = pickOne(rng, shown);
        const mid = middle(chosen.box);
        const solo = shown.every((o) => o.id === chosen.id || !holds(o.box, mid));
        if (solo && whole.every((r) => {
          const b = { x: r.box[1] - r.box[3] / 2, y: r.box[2] - r.box[4] / 2, w: r.box[3], h: r.box[4] };
          return !holds(b, mid) || overlap(b, chosen.box) > 0.85;
        })) {
          const tap = await eyes.tap(camera, mid);
          if ((tap.result === "item" || tap.result === "ask") && tap.thing.id !== chosen.id) {
            failures.push(`R4-tap-box seed=${i} expected=${chosen.id} got=${tap.thing.id} mid=(${mid.x.toFixed(3)},${mid.y.toFixed(3)}) whole=[${whole.map(fmtRow).join(", ")}]`);
            if (failures.length >= 10) break;
            continue;
          }
        }
      }

      // Two non-overlapping taps only seen by closer looks, with 0-3 random looks in between.
      const s = 0.09;
      const y = randBetween(rng, 0.25, 0.75);
      const x1 = randBetween(rng, 0.2, 0.45);
      const gap = randBetween(rng, 0.005, 0.08);
      const x2 = x1 + s + gap;
      const at1 = { x: x1, y };
      const at2 = { x: x2, y };
      const k1 = pickOne(rng, safePool);
      const k2 = pickOne(rng, safePool);
      const closerFor = (at: Point, target: Point, k: KindName): Row => {
        const look = closerWindow(at, camera);
        return row(k, boxAt((target.x - look.x) / look.w, (target.y - look.y) / look.h, s / look.w, s / look.h), 0.9);
      };

      const freshEyes = eyesOn([], [closerFor(at1, at1, k1)]);
      const t1 = await freshEyes.tap(camera, at1);
      if (t1.result !== "item" && t1.result !== "ask") continue;

      const between = Math.floor(rng() * 4);
      for (let b = 0; b < between; b++) {
        freshEyes.scene.whole = rng() < 0.5 ? [] : randomRows(rng, 1, 2, safePool);
        await freshEyes.look(camera);
      }

      freshEyes.scene.whole = [];
      freshEyes.scene.closer = [closerFor(at1, at1, k1)];
      const t1b = await freshEyes.tap(camera, at1);
      freshEyes.scene.closer = [closerFor(at2, at2, k2)];
      const t2 = await freshEyes.tap(camera, at2);
      if ((t1b.result === "item" || t1b.result === "ask") && (t2.result === "item" || t2.result === "ask")) {
        if (t1b.thing.id === t2.thing.id) {
          failures.push(`R4-same-id seed=${i} between=${between} k1=${k1} k2=${k2} x1=${x1.toFixed(3)} x2=${x2.toFixed(3)} id=${t2.thing.id}`);
        }
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R5 (S2.6): a box is gone after a clear person, animal or paper stands there about as large or larger with nothing held", async () => {
    const rng = makeRng(5005);
    const failures: string[] = [];
    const neverPool: KindName[] = ["Person", "Cat", "Dog", "Horse", "Notepaper"];
    const boxPool: KindName[] = ["Watch", "Cell Phone", "Laptop", "Camera", "Cup", "Bottle", "Keyboard", "Head Phone", "Sneakers", "Hat", "Chair", "Desk", "Car"];

    for (let i = 0; i < SCENES; i++) {
      const k = pickOne(rng, boxPool);
      const b = randomBox(rng);
      const eyes = eyesOn([row(k, b, 0.9)]);
      const first = await eyes.look(camera);
      if (!first.length) continue;

      const nk = pickOne(rng, neverPool);
      // Scale factor between 0.95 and 1.5 (about as large or slightly larger; for animals/papers also up to 2.5).
      const factor = nk === "Person" ? randBetween(rng, 0.95, 1.48) : randBetween(rng, 0.95, 2.5);
      const nw = Math.min(1, b.w * Math.sqrt(factor));
      const nh = Math.min(1, b.h * Math.sqrt(factor));
      const nb = boxAt(Math.min(1 - nw / 2, Math.max(nw / 2, b.x + b.w / 2)), Math.min(1 - nh / 2, Math.max(nh / 2, b.y + b.h / 2)), nw, nh);
      // Only check when the never box is at most 1.5x (for person + holdable) and covers the box.
      if (nk === "Person" && canBeHeld(kinds.indexOf(k)) && area(nb) > area(b) * 1.5) continue;
      if (overlap(nb, b) < 0.7) continue;

      eyes.scene.whole = [row(nk, nb, randBetween(rng, 0.31, 0.99))];
      const second = await eyes.look(camera);
      if (second.length) {
        failures.push(`R5 seed=${i} box=${k}@${fmtBox(b)} never=${nk}@${fmtBox(nb)} areaRatio=${(area(nb) / area(b)).toFixed(2)}`);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R6: the order of the model's answers never changes the result", async () => {
    const rng = makeRng(6006);
    const failures: string[] = [];
    for (let i = 0; i < SCENES; i++) {
      const whole = randomRows(rng, 1, 5);
      const closer = rng() < 0.7 ? randomRows(rng, 1, 5) : [];
      const at = randomTap(rng);
      const a = await eyesOn(whole, closer).tap(camera, at);
      const b = await eyesOn(shuffle(rng, whole), shuffle(rng, closer)).tap(camera, at);
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        failures.push(`R6 ${fmtScene(i, whole, closer, at, { a: a.result, b: b.result })}`);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R7: a hidden track gives no box before a thing is matched to it again", () => {
    const rng = makeRng(7007);
    const failures: string[] = [];
    const boxPool: KindName[] = ["Watch", "Cell Phone", "Cup", "Stuffed Toy", "Camera", "Hat"];
    const neverPool: KindName[] = ["Person", "Cat", "Dog", "Horse", "Notepaper"];

    for (let i = 0; i < SCENES; i++) {
      const k = pickOne(rng, boxPool);
      const b = randomBox(rng);
      const { follow } = startFollowing();
      const first = follow([seen(k, b, randBetween(rng, 0.5, 0.99))]);
      if (!first.length) continue;
      const hiddenId = first[0]!.id;

      // Hide it with a clear never in the same box.
      const nk = pickOne(rng, neverPool);
      const afterHide = follow([seen(nk, b, randBetween(rng, 0.35, 0.99))]);
      if (afterHide.some((t) => t.id === hiddenId)) {
        failures.push(`R7-hide seed=${i} id=${hiddenId} k=${k} nk=${nk}`);
        if (failures.length >= 10) break;
        continue;
      }

      // Follow with 1..GAP+1 frames with no matching thing (empty or only nevers).
      const blanks = 1 + Math.floor(rng() * (GAP + 1));
      for (let f = 0; f < blanks; f++) {
        const frame = rng() < 0.6 ? [] : [seen(pickOne(rng, neverPool), randomBox(rng), randBetween(rng, 0.35, 0.99))];
        const shown = follow(frame);
        if (shown.some((t) => t.id === hiddenId)) {
          failures.push(`R7-reappear seed=${i} frame=${f + 1}/${blanks} id=${hiddenId} k=${k} nk=${nk}`);
          break;
        }
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R8: things that move steadily, stop, or stand still while never touching keep their numbers", () => {
    const rng = makeRng(8008);
    const failures: string[] = [];
    const pool: KindName[] = ["Watch", "Cup", "Cell Phone", "Camera"];
    const RUNS = 1000;

    for (let i = 0; i < RUNS; i++) {
      const count = 2 + Math.floor(rng() * 4);
      const frames = 6 + Math.floor(rng() * 5);
      const items = Array.from({ length: count }, () => {
        const size = randBetween(rng, 0.06, 0.1);
        const mode = Math.floor(rng() * 3); // 0: steady, 1: move then stop, 2: stand still
        const speed = mode === 2 ? 0 : randBetween(rng, 0.01, Math.min(0.08, size * 0.9));
        const angle = rng() * Math.PI * 2;
        const dx = Math.cos(angle) * speed;
        const dy = Math.sin(angle) * speed;
        const stopAt = mode === 1 ? 1 + Math.floor(rng() * (frames - 2)) : frames;
        const x0 = randBetween(rng, 0.12, 0.88);
        const y0 = randBetween(rng, 0.12, 0.88);
        const kind = rng() < 0.6 ? pool[0]! : pickOne(rng, pool);
        return { kind, size, x0, y0, dx, dy, stopAt, mode };
      });

      const posAt = (item: (typeof items)[number], f: number) => {
        const steps = Math.min(f, item.stopAt);
        return { x: item.x0 + item.dx * steps, y: item.y0 + item.dy * steps };
      };

      // Skip scenes where any item leaves the safe interior or any two boxes ever touch.
      let valid = true;
      for (let f = 0; f < frames && valid; f++) {
        const boxes: Box[] = [];
        for (const item of items) {
          const p = posAt(item, f);
          const half = item.size / 2;
          if (p.x - half < 0.05 || p.x + half > 0.95 || p.y - half < 0.05 || p.y + half > 0.95) {
            valid = false;
            break;
          }
          const b = boxAt(p.x, p.y, item.size);
          for (const o of boxes) {
            const margin = 0.01;
            const sepX = b.x + b.w + margin <= o.x || o.x + o.w + margin <= b.x;
            const sepY = b.y + b.h + margin <= o.y || o.y + o.h + margin <= b.y;
            if (!sepX && !sepY) {
              valid = false;
              break;
            }
          }
          boxes.push(b);
        }
      }
      if (!valid) continue;

      const { follow } = startFollowing();
      const firstFrame = items.map((item) => {
        const p = posAt(item, 0);
        return seen(item.kind, boxAt(p.x, p.y, item.size), 0.9);
      });
      const initial = follow(firstFrame);
      const expectedIds = items.map((item) => {
        const p = posAt(item, 0);
        return [...initial].sort((a, b) => {
          const ma = middle(a.box);
          const mb = middle(b.box);
          return Math.hypot(ma.x - p.x, ma.y - p.y) - Math.hypot(mb.x - p.x, mb.y - p.y);
        })[0]!.id;
      });

      for (let f = 1; f < frames; f++) {
        const picture = items.map((item) => {
          const p = posAt(item, f);
          const jitter = item.mode === 2 || f > item.stopAt ? (rng() - 0.5) * 0.002 : 0;
          return seen(item.kind, boxAt(p.x + jitter, p.y + jitter, item.size), 0.9);
        });
        const shown = follow(shuffle(rng, picture));
        if (shown.length !== items.length) {
          failures.push(`R8-count seed=${i} f=${f} expected=${items.length} got=${shown.length}`);
          break;
        }
        const bad = items.findIndex((item, idx) => {
          const p = posAt(item, f);
          const nearest = [...shown].sort((a, b) => {
            const ma = middle(a.box);
            const mb = middle(b.box);
            return Math.hypot(ma.x - p.x, ma.y - p.y) - Math.hypot(mb.x - p.x, mb.y - p.y);
          })[0]!;
          return nearest.id !== expectedIds[idx];
        });
        if (bad !== -1) {
          failures.push(`R8-swap seed=${i} f=${f} item=${bad} expectedIds=${JSON.stringify(expectedIds)} got=${JSON.stringify(shown.map((t) => ({ id: t.id, x: +middle(t.box).x.toFixed(3), y: +middle(t.box).y.toFixed(3) })))}`);
          break;
        }
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R9: nothing comes back with its old number after more than GAP pictures", () => {
    const rng = makeRng(9009);
    const failures: string[] = [];
    const pool: KindName[] = ["Watch", "Cell Phone", "Cup", "Camera", "Hat", "Sneakers"];

    for (let i = 0; i < SCENES; i++) {
      const k = pickOne(rng, pool);
      const b = randomBox(rng);
      const s = seen(k, b, randBetween(rng, 0.5, 0.99));
      const { follow, idOf } = startFollowing();
      const fromTap = rng() < 0.5;
      const oldId = fromTap ? idOf(s) : follow([s])[0]!.id;

      const gap = GAP + 1 + Math.floor(rng() * 3);
      for (let g = 0; g < gap; g++) {
        const shown = follow([]);
        if (g >= GAP && shown.length) {
          failures.push(`R9-still-shown seed=${i} fromTap=${fromTap} g=${g}`);
          break;
        }
      }
      const back = follow([s]);
      if (back.some((t) => t.id === oldId)) {
        failures.push(`R9-reused seed=${i} fromTap=${fromTap} gap=${gap} oldId=${oldId} k=${k}`);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R10 (S2.3): big thing behind, two clear boxes of different kinds of similar size with tap in middle never returns an item", async () => {
    const rng = makeRng(10010);
    const failures: string[] = [];
    const bigKinds = kinds.filter((_, k) => isBig(k));
    const distinctPool: KindName[] = [
      "Chair", "Bicycle", "Monitor/TV", "Refrigerator", "Oven", "Piano", "Toilet", "Sink", "Bathtub", "Scooter",
      "Cup", "Bottle", "Watch", "Cell Phone", "Laptop", "Camera", "Keyboard", "Head Phone", "Sneakers", "Hat",
      "Book", "Wallet/Purse", "Desk", "Bed", "Couch", "Coffee Table",
    ];
    for (let i = 0; i < 400; i++) {
      const bgKind = pickOne(rng, bigKinds);
      const bgBox = boxAt(0.5, 0.5, randBetween(rng, 0.85, 0.98), randBetween(rng, 0.85, 0.98));
      const whole = [row(bgKind, bgBox, randBetween(rng, 0.7, 0.98))];

      const at = { x: randBetween(rng, 0.35, 0.65), y: randBetween(rng, 0.35, 0.65) };
      const look = closerWindow(at, camera);
      const spot = { x: (at.x - look.x) / look.w, y: (at.y - look.y) / look.h };

      const k1 = pickOne(rng, distinctPool);
      let k2 = pickOne(rng, distinctPool);
      while (k2 === k1 || (categoryOf(kinds.indexOf(k1)) !== null && categoryOf(kinds.indexOf(k1)) !== "other" && categoryOf(kinds.indexOf(k1)) === categoryOf(kinds.indexOf(k2)))) {
        k2 = pickOne(rng, distinctPool);
      }

      // In closer-look coordinates, place two boxes of similar size side by side (or stacked) with the tap in the middle between them.
      const size = randBetween(rng, 0.22, 0.38);
      const size2 = size * randBetween(rng, 0.92, 1.08);
      const maxOffset = Math.min(size, size2) * 0.45;
      const offset = randBetween(rng, Math.min(size, size2) * 0.25, maxOffset);
      const vertical = rng() < 0.5;
      const b1 = vertical ? boxAt(spot.x, spot.y - offset, size) : boxAt(spot.x - offset, spot.y, size);
      const b2 = vertical ? boxAt(spot.x, spot.y + offset, size2) : boxAt(spot.x + offset, spot.y, size2);
      if (b1.x < 0.02 || b1.y < 0.02 || b1.x + b1.w > 0.98 || b1.y + b1.h > 0.98) continue;
      if (b2.x < 0.02 || b2.y < 0.02 || b2.x + b2.w > 0.98 || b2.y + b2.h > 0.98) continue;
      if (overlap(b1, b2) > 0.6) continue;

      const closer = [row(k1, b1, randBetween(rng, 0.6, 0.98)), row(k2, b2, randBetween(rng, 0.6, 0.98))];
      const eyes = eyesOn(whole, closer);
      const res = await eyes.tap(camera, at);
      if (res.result === "item" || res.result === "ask") {
        failures.push(`R10 seed=${i} bg=${bgKind} k1=${k1} k2=${k2} res=${res.result} ${fmtScene(i, whole, closer, at, res.thing)}`);
        if (failures.length >= 10) break;
      }
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R11 (S2.6): person and held/portable thing give the same answer from the whole picture or only the closer look", async () => {
    const rng = makeRng(11011);
    const failures: string[] = [];
    // Every kind the app shows or asks about that is portable (not living/paper/big/surface/car/sign/fixed).
    const portableKinds = kinds.filter((_, k) => isPortable(k));
    expect(portableKinds.length).toBeGreaterThan(200);

    for (let i = 0; i < 400; i++) {
      const k = pickOne(rng, portableKinds);
      const at = { x: randBetween(rng, 0.35, 0.65), y: randBetween(rng, 0.35, 0.65) };
      const look = closerWindow(at, camera);
      const personSize = randBetween(rng, 0.55, 0.85);
      const personBox = boxAt(at.x, at.y, Math.min(personSize, 2 * Math.min(at.x, 1 - at.x)), Math.min(personSize, 2 * Math.min(at.y, 1 - at.y)));
      const personRow = row("Person", personBox, randBetween(rng, 0.7, 0.98));

      // Place the thing fully inside both the person box and the closer look window, smaller than the person.
      const maxW = Math.min(look.w * 0.6, personBox.w * 0.55);
      const maxH = Math.min(look.h * 0.6, personBox.h * 0.55);
      const w = randBetween(rng, maxW * 0.35, maxW * 0.85);
      const h = randBetween(rng, maxH * 0.35, maxH * 0.85);
      const cx = at.x + randBetween(rng, -w * 0.15, w * 0.15);
      const cy = at.y + randBetween(rng, -h * 0.15, h * 0.15);
      const thingWholeBox = boxAt(cx, cy, w, h);
      const thingCloserBox = {
        x: (thingWholeBox.x - look.x) / look.w,
        y: (thingWholeBox.y - look.y) / look.h,
        w: thingWholeBox.w / look.w,
        h: thingWholeBox.h / look.h,
      };
      // Ensure it is not cut off by the closer look edges.
      if (thingCloserBox.x <= 0.03 || thingCloserBox.y <= 0.03 || thingCloserBox.x + thingCloserBox.w >= 0.97 || thingCloserBox.y + thingCloserBox.h >= 0.97) continue;

      const sure = randBetween(rng, 0.6, 0.98);
      const expected = categoryOf(kinds.indexOf(k)) !== null ? "item" : "ask";
      const wholeAns = await eyesOn([personRow, row(k, thingWholeBox, sure)], []).tap(camera, at);
      const closerAns = await eyesOn([personRow], [row(k, thingCloserBox, sure)]).tap(camera, at);
      if (wholeAns.result !== expected || closerAns.result !== expected) {
        failures.push(`R11 seed=${i} kind=${k} cat=${categoryOf(kinds.indexOf(k))} canBeHeld=${canBeHeld(kinds.indexOf(k))} expected=${expected} whole=${wholeAns.result} closer=${closerAns.result}`);
        if (failures.length >= 10) break;
      }
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  it("R12: 2 to 5 standing non-overlapping things of the same kind seen only in closer looks keep their numbers across random taps and empty looks", async () => {
    const rng = makeRng(12012);
    const failures: string[] = [];
    const pool: KindName[] = ["Watch", "Cup", "Cell Phone", "Camera", "Bottle"];

    for (let i = 0; i < 400; i++) {
      const k = pickOne(rng, pool);
      const count = 2 + Math.floor(rng() * 4);
      const size = 0.07;
      // Place `count` non-overlapping things near each other so closer-look proximity would otherwise confuse them.
      const centers: Point[] = [];
      for (let attempt = 0; attempt < 100 && centers.length < count; attempt++) {
        const pt = { x: randBetween(rng, 0.25, 0.75), y: randBetween(rng, 0.25, 0.75) };
        const ok = centers.every((o) => Math.abs(o.x - pt.x) >= size * 1.15 || Math.abs(o.y - pt.y) >= size * 1.15);
        if (ok) centers.push(pt);
      }
      if (centers.length < 2) continue;

      const closerFor = (at: Point, target: Point): Row => {
        const look = closerWindow(at, camera);
        return row(k, boxAt((target.x - look.x) / look.w, (target.y - look.y) / look.h, size / look.w, size / look.h), 0.9);
      };

      const eyes = eyesOn([], []);
      // Track each thing's assigned id across up to GAP empty looks in total (since a track only survives GAP missed looks).
      const idFor = new Map<number, number>();
      let emptyLooks = 0;

      const steps = 6 + Math.floor(rng() * 5);
      let failed = false;
      for (let s = 0; s < steps && !failed; s++) {
        // Occasionally run empty looks, keeping the total <= GAP so every tracked thing survives.
        if (emptyLooks < GAP && rng() < 0.45) {
          const blanks = 1 + Math.floor(rng() * (GAP - emptyLooks));
          for (let b = 0; b < blanks; b++) {
            eyes.scene.whole = [];
            await eyes.look(camera);
            emptyLooks += 1;
          }
        }
        const idx = Math.floor(rng() * centers.length);
        const pt = centers[idx]!;
        eyes.scene.whole = [];
        eyes.scene.closer = [closerFor(pt, pt)];
        const res = await eyes.tap(camera, pt);
        if (res.result !== "item" && res.result !== "ask") {
          failures.push(`R12-noitem seed=${i} step=${s} res=${res.result}`);
          failed = true;
          break;
        }
        const id = res.thing.id;
        const prev = idFor.get(idx);
        if (prev !== undefined && prev !== id) {
          failures.push(`R12-changed seed=${i} step=${s} kind=${k} thing=${idx} expected=${prev} got=${id} emptyLooks=${emptyLooks}`);
          failed = true;
          break;
        }
        for (const [otherIdx, otherId] of idFor) {
          if (otherIdx !== idx && otherId === id) {
            failures.push(`R12-shared seed=${i} step=${s} kind=${k} thing=${idx} shares id=${id} with thing=${otherIdx}`);
            failed = true;
            break;
          }
        }
        idFor.set(idx, id);
      }
      if (failures.length >= 10) break;
    }
    if (failures.length) console.log(failures.join("\n"));
    expect(failures).toEqual([]);
  });

  // Unused import guard for score & categoryOf if needed.
  it("smoke: helper imports", () => {
    expect(score(0.5)).toBe(0);
    expect(categoryOf(kinds.indexOf("Watch"))).toBe("watch");
  });
});
