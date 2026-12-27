import { describe, expect, it } from "vitest";
import { openEyes, type Models } from "@/vision/eyes";
import { isNever, kinds, PERSON } from "@/vision/kinds";
import type { Box, Row } from "@/vision/things";
import { boxAt, row, type KindName } from "./helpers";

type Picture = { width: number; height: number; part?: Box };
/** Models that always see the same: `whole` in the whole picture, `closer` in any part of it. */
function eyesOn(whole: Row[], closer: Row[] = []) {
  const asked: string[] = [];
  const parts: Box[] = [];
  const scene = { whole, closer, fail: false };
  const models: Models<Picture> = {
    find: async (_, part) => {
      if (scene.fail) throw new Error("a useless answer");
      const all = part.w === 1 && part.h === 1;
      return (asked.push(all ? "whole" : "part"), all ? scene.whole : scene.closer);
    },
    print: async (_, part) => (asked.push("print"), parts.push(part), [1, 2, 3]),
    cut: async (picture, part) => ({ ...picture, part }),
  };
  return { ...openEyes(models), asked, parts, scene };
}
const camera: Picture = { width: 1280, height: 720 };
const photo: Picture = { width: 4000, height: 3000 };

describe("looking and tapping", () => {
  it("gives a tapped thing the number of its box, and a fingerprint and a crop of the same part", async () => {
    const eyes = eyesOn([row("Cell Phone", boxAt(0.5, 0.5))]);
    const [shown] = await eyes.look(camera);
    const tap = await eyes.tap(camera, { x: 0.45, y: 0.55 });
    expect(tap).toMatchObject({ result: "item", thing: { id: shown!.id, category: "phone" }, fingerprint: [1, 2, 3] });
    if (!("crop" in tap)) throw new Error("no crop");
    expect(tap.crop.part).toEqual(eyes.parts[0]);
    expect(tap.crop.part!.w).toBeCloseTo(0.24);
    expect(eyes.asked).toEqual(["whole", "whole", "print"]);
  });

  it("looks closer at a seventh thing that got no box, however sure the first look is (S2.3, S2.6)", async () => {
    const watches = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((x) => row("Watch", boxAt(x, 0.15, 0.1), 0.95));
    const eyes = eyesOn([...watches, row("Car", boxAt(0.5, 0.7, 0.2), 0.85)], [row("Cat", boxAt(0.5, 0.5, 0.4), 0.96)]);
    expect(await eyes.look(camera)).toHaveLength(6);
    const tap = await eyes.tap(camera, { x: 0.5, y: 0.7 });
    expect(tap.result).not.toBe("item");
    expect(eyes.asked).toEqual(["whole", "whole", "part"]);
  });

  const watches = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((x) => row("Watch", boxAt(x, 0.08, 0.1), 0.95));

  it("has all of something large in the second look, not just a slice of it", async () => {
    const eyes = eyesOn([...watches, row("Car", boxAt(0.5, 0.6, 0.6, 0.5), 0.85)], [row("Car", boxAt(0.5, 0.5, 0.8), 0.9)]);
    const looks: Box[] = [];
    const { look, tap } = openEyes<Picture>({ find: async (_, part) => (looks.push(part), part.w === 1 && part.h === 1 ? eyes.scene.whole : eyes.scene.closer), print: async () => [1], cut: async (picture) => picture });
    expect(await look(photo)).toHaveLength(6);
    expect(await tap(photo, { x: 0.3, y: 0.45 })).toMatchObject({ result: "item", thing: { category: "car" } });
    const last = looks.at(-1)!;
    expect(last.w).toBeLessThan(1.001);
    expect([last.x <= 0.2, last.y <= 0.35, last.x + last.w >= 0.8, last.y + last.h >= 0.85]).toEqual([true, true, true, true]);
  });

  it("asks or says closer when the second look at a thing without a box has a card, or two phones (S2.3)", async () => {
    const whole = [...watches, row("Cell Phone", boxAt(0.5, 0.7, 0.2), 0.85)];
    for (const [closer, right] of [
      [[row("Poker Card", boxAt(0.5, 0.5, 0.4), 0.98)], ["ask", "closer"]],
      [[row("Cell Phone", boxAt(0.42, 0.5, 0.4), 0.9), row("Cell Phone", boxAt(0.58, 0.5, 0.4), 0.9)], ["closer"]],
    ] as const) {
      const eyes = eyesOn(whole, [...closer]);
      expect(await eyes.look(camera)).toHaveLength(6);
      expect(right).toContain((await eyes.tap(camera, { x: 0.5, y: 0.7 })).result);
    }
  });

  it("gives nothing just beside a dog that also looks like a toy (S2.6)", async () => {
    const [dog, toy] = [row("Dog", boxAt(0.5, 0.5), 0.98), row("Stuffed Toy", boxAt(0.5, 0.5), 0.8)];
    for (const x of [0.5, 0.61]) expect((await eyesOn([dog, toy], [row("Dog", boxAt(0.5, 0.5, 0.5), 0.98)]).tap(camera, { x, y: 0.5 })).result).toBe("nothing");
  });

  it("looks again when the finger is not in the box that people saw, also when the thing in it moved there (S2.3, S2.6)", async () => {
    const eyes = eyesOn([row("Car", boxAt(0.35, 0.5), 0.9)], [row("Cat", boxAt(0.5, 0.5, 0.6), 0.96)]);
    expect(await eyes.look(camera)).toHaveLength(1);
    eyes.scene.whole = [row("Car", boxAt(0.5, 0.5), 0.9)];
    expect((await eyes.tap(camera, { x: 0.5, y: 0.5 })).result).not.toBe("item");
  });

  it("keeps two watches apart that cross, when each is tapped at its own outer edge (S2.2)", async () => {
    const eyes = eyesOn([row("Watch", boxAt(0.3, 0.5), 0.9), row("Watch", boxAt(0.7, 0.5), 0.9)]);
    await eyes.look(camera);
    for (const step of [0.36, 0.42, 0.48]) {
      eyes.scene.whole = [row("Watch", boxAt(step, 0.5), 0.9), row("Watch", boxAt(1 - step, 0.5), 0.9)];
      await eyes.look(camera);
    }
    const [left, right] = [await eyes.tap(camera, { x: 0.39, y: 0.5 }), await eyes.tap(camera, { x: 0.61, y: 0.5 })];
    if (!("thing" in left) || !("thing" in right)) throw new Error("nothing tapped");
    expect(left.thing.id).not.toBe(right.thing.id);
  });

  it("looks closer where there is no box, and asks when the kind is not known", async () => {
    const eyes = eyesOn([], [row("Cup", boxAt(0.5, 0.5), 0.4)]);
    const tap = await eyes.tap(camera, { x: 0.5, y: 0.5 });
    expect(tap).toMatchObject({ result: "ask", thing: { category: null } });
    if (!("thing" in tap)) throw new Error("no thing");
    expect(tap.thing.box.w).toBeCloseTo(0.28125 * 0.2);
    expect(eyes.asked).toEqual(["whole", "part", "print"]);
  });

  it.each([
    ["a person", [row("Person", boxAt(0.5, 0.5, 0.6))], "nothing"],
    ["a cat on a bed", [row("Bed", boxAt(0.5, 0.5, 0.9)), row("Cat", boxAt(0.5, 0.5, 0.3))], "nothing"],
    ["an empty wall", [], "nothing"],
    ["something faint", [row("Cup", boxAt(0.5, 0.5), 0.2)], "closer"],
  ] as const)("makes no fingerprint and no crop for %s", async (_, scene, result) => {
    const eyes = eyesOn([...scene]);
    expect(await eyes.tap(camera, { x: 0.5, y: 0.5 })).toEqual({ result });
    expect(eyes.asked).not.toContain("print");
  });

  it.each([
    ["a doubtful watch on a person", [row("Person", boxAt(0.5, 0.5, 0.8)), row("Watch", boxAt(0.5, 0.5), 0.8, ["Person", 0.4])]],
    ["a doubtful toy on a dog", [row("Dog", boxAt(0.5, 0.5, 0.6)), row("Stuffed Toy", boxAt(0.5, 0.5, 0.3), 0.6, ["Dog", 0.4])]],
    ["a weak watch on a person", [row("Person", boxAt(0.5, 0.5, 0.8)), row("Watch", boxAt(0.5, 0.5), 0.35)]],
    ["a weak hat on a cat", [row("Cat", boxAt(0.5, 0.5, 0.6)), row("Hat", boxAt(0.5, 0.5), 0.35)]],
    ["a weak chair behind a person", [row("Person", boxAt(0.5, 0.5, 0.8)), row("Chair", boxAt(0.5, 0.5, 0.5), 0.35)]],
    ["a weak sign on a person", [row("Person", boxAt(0.5, 0.5, 0.8)), row("Traffic Sign", boxAt(0.5, 0.5), 0.35)]],
  ] as const)("does not ask about %s, which has no box", async (_, scene) => {
    const eyes = eyesOn([...scene]);
    expect(await eyes.look(camera)).toEqual([]);
    expect(await eyes.tap(camera, { x: 0.5, y: 0.5 })).toEqual({ result: "nothing" });
    expect(eyes.asked).not.toContain("print");
  });

  describe.each(kinds.filter((_, kind) => isNever(kind)))("%s", (name) => {
    // The finger is on the part of it that sticks out from under something surer, in almost the same place.
    const place = boxAt(0.5, 0.5, 0.4);
    const shifted = boxAt(0.55, 0.5, 0.4);
    const edge = { x: 0.32, y: 0.5 };
    const hidden: [string, Row[]][] = [
      ...(["Book", "Stuffed Toy", "Cell Phone", "Chair", "Dog", "Person", "Notepaper"] as const).filter((other) => other !== name)
        .map((other): [string, Row[]] => [`under a surer ${other}`, [row(name, place, 0.85), row(other, shifted, 0.9)]]),
      ["as the second guess of a row that is dropped", [row("Book", place, 0.85, [name, 0.6]), row("Book", shifted, 0.9)]],
      ["as the second guess of a row that stays", [row("Book", place, 0.85, [name, 0.6])]],
      ["just above the threshold", [row(name, place, 0.31), row("Book", shifted, 0.9)]],
    ];

    it.each(hidden)("is never hidden %s", async (_, scene) => {
      // A person may hold a laptop, so for them something nobody holds is behind.
      const backgrounds: KindName[] = kinds.indexOf(name) === PERSON ? ["Car", "Refrigerator"] : ["Laptop", "Car", "Refrigerator"];
      for (const background of backgrounds) {
        const eyes = eyesOn([row(background, boxAt(0.5, 0.5, 1), 0.95), ...scene]);
        expect(await eyes.tap(camera, edge)).toEqual({ result: "nothing" });
        expect(eyes.asked).not.toContain("print");
      }
      // The same when only the closer look sees it. The finger is in the middle of that look.
      const closer = scene.map((one): Row => ({ ...one, box: [one.box[0], one.box[1] + 0.18, one.box[2], one.box[3], one.box[4]] }));
      const eyes = eyesOn([row("Refrigerator", boxAt(0.5, 0.5, 1), 0.95)], closer);
      expect(await eyes.tap(camera, { x: 0.5, y: 0.5 })).toEqual({ result: "nothing" });
      expect(eyes.asked).toEqual(["whole", "part"]);
    });
  });

  it("still finds what a person wears or holds: by its box, or in the closer look when the first one was weak", async () => {
    const person = row("Person", boxAt(0.5, 0.5, 0.8));
    for (const sure of [0.45, 0.9]) {
      const eyes = eyesOn([person, row("Watch", boxAt(0.5, 0.5), sure)]);
      const [shown] = await eyes.look(camera);
      expect(await eyes.tap(camera, { x: 0.5, y: 0.5 })).toMatchObject({ result: sure > 0.5 ? "item" : "ask", thing: { id: shown!.id } });
    }
    const weak = eyesOn([person, row("Watch", boxAt(0.5, 0.5), 0.35)], [row("Watch", boxAt(0.5, 0.5), 0.8)]);
    expect(await weak.tap(camera, { x: 0.5, y: 0.5 })).toMatchObject({ result: "item", thing: { category: "watch" } });
  });

  it("always asks before a picture of a bank card or a table is sent", async () => {
    // What the real model said about a made-up bank card.
    const card = row("Traffic Sign", boxAt(0.5, 0.5, 0.45), 0.8);
    expect((await eyesOn([card]).tap(camera, { x: 0.5, y: 0.5 })).result).toBe("ask");
    expect((await eyesOn([row("Desk", boxAt(0.5, 0.5, 1))]).tap(camera, { x: 0.5, y: 0.5 })).result).toBe("ask");
    expect((await eyesOn([row("Refrigerator", boxAt(0.5, 0.5, 1))], [card]).tap(camera, { x: 0.5, y: 0.5 })).result).toBe("ask");
  });

  it("treats a chosen photo as a picture of its own, without anything left from the camera", async () => {
    const eyes = eyesOn([row("Cup", boxAt(0.2, 0.2)), row("Lamp", boxAt(0.8, 0.8))]);
    const before = await eyes.look(camera);
    eyes.scene.whole = [row("Cup", boxAt(0.22, 0.2)), row("Cat", boxAt(0.8, 0.2))];
    const things = await eyes.look(photo);
    expect(things).toHaveLength(1);
    expect(before.map(({ id }) => id)).not.toContain(things[0]!.id);
    expect(things[0]!.box.x).toBeCloseTo(0.12);
    expect(await eyes.tap(photo, { x: 0.22, y: 0.2 })).toMatchObject({ result: "item", thing: { id: things[0]!.id } });
    expect(await eyes.tap(photo, { x: 0.8, y: 0.2 })).toEqual({ result: "nothing" });
  });

  it.each([["Watch", 0], ["Watch", 0.04], ["Watch", 0.08], ["Watch", 0.1], ["Traffic Sign", 0.08]] as const)("gives a %s that moved %s the same number in a tap as in the looks around it", async (name, by) => {
    const eyes = eyesOn([row(name, boxAt(0.4, 0.5, 0.1))]);
    const [first] = await eyes.look(camera);
    eyes.scene.whole = [row(name, boxAt(0.4 + by, 0.5, 0.1))];
    const at = { x: 0.4 + by, y: 0.5 };
    expect(await eyes.tap(camera, at)).toMatchObject({ thing: { id: first!.id } });
    expect((await eyes.look(camera))[0]!.id).toBe(first!.id);
    expect(await eyes.tap(camera, at)).toMatchObject({ thing: { id: first!.id } });
  });

  it("does not give a tapped thing the number of its neighbour, or of something else that was there", async () => {
    // All cups move by almost the distance between them, so each stands where another one was.
    const cups = (by: number) => [0.2, 0.32, 0.44].map((x) => row("Cup", boxAt(x + by, 0.5, 0.1)));
    const eyes = eyesOn(cups(0));
    for (const by of [0, 0.05, 0.1, 0.17, 0.26]) {
      eyes.scene.whole = cups(by);
      const tapped = [];
      for (const x of [0.2, 0.32, 0.44]) tapped.push(await eyes.tap(camera, { x: x + by, y: 0.5 }));
      expect((await eyes.look(camera)).map(({ id }) => id)).toEqual(tapped.map((tap) => ("thing" in tap ? tap.thing.id : 0)));
    }
    // After a jump, the cup on the left stands nearest to where the one on the right was. The look gives it that number, so the
    // tap on the right one may not.
    const jump = eyesOn([row("Cup", boxAt(0.3, 0.5, 0.1)), row("Cup", boxAt(0.42, 0.5, 0.1))]);
    await jump.look(camera);
    jump.scene.whole = [row("Cup", boxAt(0.37, 0.5, 0.1)), row("Cup", boxAt(0.49, 0.5, 0.1))];
    const right = await jump.tap(camera, { x: 0.49, y: 0.5 });
    const shown = (await jump.look(camera)).find(({ box }) => Math.abs(box.x + box.w / 2 - 0.49) < 0.02);
    expect(right).toMatchObject({ thing: { id: shown!.id } });

    eyes.scene.whole = [row("Watch", boxAt(0.7, 0.5, 0.05))];
    const tap = await eyes.tap(camera, { x: 0.7, y: 0.5 });
    expect(tap).toMatchObject({ thing: { id: (await eyes.look(camera)).find(({ category }) => category === "watch")!.id } });
  });

  it("keeps the number of a thing that was tapped before it had a box, and gives it no box of its own", async () => {
    // Only the closer look finds it.
    const eyes = eyesOn([], [row("Watch", boxAt(0.5, 0.5))]);
    const tap = async () => { const tapped = await eyes.tap(camera, { x: 0.5, y: 0.5 }); return "thing" in tapped ? tapped.thing.id : 0; };
    const id = await tap();
    expect(await tap()).toBe(id);
    expect(await eyes.look(camera)).toEqual([]);
    const place = boxAt(0.5, 0.5, 0.05625, 0.1);
    eyes.scene.whole = [row("Watch", place, 0.35)];
    expect(await eyes.look(camera)).toEqual([]);
    eyes.scene.whole = [row("Watch", place)];
    expect(await eyes.look(camera)).toMatchObject([{ id }]);
  });

  it("starts fresh for a chosen photo as large as the camera picture, and again for the first look after it", async () => {
    const eyes = eyesOn([row("Cup", boxAt(0.5, 0.5)), row("Lamp", boxAt(0.8, 0.8))]);
    const before = await eyes.look(camera);
    eyes.scene.whole = [row("Cup", boxAt(0.52, 0.5))];
    const chosen = await eyes.choose(camera);
    expect(chosen).toHaveLength(1);
    // Exactly where the model saw it.
    expect(chosen[0]!.box.x).toBeCloseTo(0.42, 10);
    expect(before.map(({ id }) => id)).not.toContain(chosen[0]!.id);
    for (let i = 0; i < 2; i++) expect(await eyes.tap(camera, { x: 0.52, y: 0.5 })).toMatchObject({ result: "item", thing: { id: chosen[0]!.id } });

    eyes.scene.whole = [row("Cup", boxAt(0.54, 0.5))];
    const after = await eyes.look(camera);
    expect(after).toHaveLength(1);
    expect(after[0]!.box.x).toBeCloseTo(0.44, 10);
    expect([...before, ...chosen].map(({ id }) => id)).not.toContain(after[0]!.id);
    expect((await eyes.look(camera))[0]!.id).toBe(after[0]!.id);
  });

  it("forgets the camera picture even when the chosen photo fails", async () => {
    const eyes = eyesOn([row("Cup", boxAt(0.5, 0.5))]);
    const [before] = await eyes.look(camera);
    eyes.scene.fail = true;
    await expect(eyes.choose(camera)).rejects.toThrow("useless");
    eyes.scene.fail = false;
    expect((await eyes.look(camera))[0]!.id).not.toBe(before!.id);
  });

  it("places the finger in the pixels the closer look really got, so the edge of a pet counts", async () => {
    const square = { width: 1000, height: 1000 };
    const eyes = eyesOn([row("Refrigerator", boxAt(0.5, 0.5, 0.9))], [row("Cat", { x: 0.5004, y: 0.3, w: 0.4, h: 0.4 })]);
    expect(await eyes.tap(square, { x: 0.5009, y: 0.5 })).toEqual({ result: "nothing" });
    expect(eyes.asked).toEqual(["whole", "part"]);
  });

  it("makes no fingerprint when the finger is between two things", async () => {
    const two = [row("Cup", boxAt(0.4375, 0.5, 0.25)), row("Bottle", boxAt(0.5625, 0.5, 0.25))];
    for (const [whole, closer] of [[two, []], [[], two], [two, two], [two.toReversed(), two]]) {
      const eyes = eyesOn(whole!, closer);
      expect(await eyes.tap(camera, { x: 0.5, y: 0.5 })).toEqual({ result: "closer" });
      expect(eyes.asked).toEqual(["whole", "part"]);
    }
  });

  it("gives nothing for a tap outside the picture", async () => {
    const eyes = eyesOn([row("Cup", boxAt(0.5, 0.5, 1))]);
    for (const at of [{ x: 1.1, y: 0.5 }, { x: 0.5, y: -0.1 }, { x: NaN, y: 0.5 }]) expect(await eyes.tap(camera, at)).toEqual({ result: "nothing" });
    expect(eyes.asked).toEqual([]);
  });
});
