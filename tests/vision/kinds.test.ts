import { describe, expect, it } from "vitest";
import { categoryNames } from "@/catalogue/types";
import { alike, canBeHeld, categoryOf, isBig, isNever, isPortable, kinds } from "@/vision/kinds";
import { kindOf } from "./helpers";

describe("kinds", () => {
  it("has every answer of the model, in its order", () => {
    expect(kinds).toHaveLength(366);
    expect(new Set(kinds).size).toBe(366);
    // Places taken from the model's own settings, spread over the list.
    const known = { 0: "None", 1: "Person", 62: "Cell Phone", 74: "Laptop", 126: "Head Phone", 140: "Cat", 208: "earphone", 244: "Tablet", 282: "Notepaper", 365: "Table Tennis" };
    for (const [at, name] of Object.entries(known)) expect(kinds[Number(at)]).toBe(name);
  });

  it("finds a kind for each of our categories, except game consoles, which the model does not know", () => {
    const found = new Set(kinds.map((_, kind) => categoryOf(kind)));
    expect(categoryNames.filter((name) => !found.has(name))).toEqual(["console"]);
  });

  it.each(["Person", "Cat", "Dog", "Horse", "Goldfish", "Notepaper"] as const)("never gives %s a category", (name) => {
    expect(isNever(kindOf(name))).toBe(true);
    expect(categoryOf(kindOf(name))).toBeNull();
    expect(canBeHeld(kindOf(name))).toBe(false);
  });

  it.each(["None", "Book", "Traffic Sign", "Poker Card", "Picture/Frame", "Desk", "Bed"] as const)("does not trust %s enough to send a picture without asking", (name) => {
    expect(isNever(kindOf(name))).toBe(false);
    expect(categoryOf(kindOf(name))).toBeNull();
  });

  it("knows other things without a category of their own", () => {
    expect(categoryOf(kindOf("Stuffed Toy"))).toBe("other");
    expect(categoryOf(kindOf("Refrigerator"))).toBe("other");
    expect(isBig(kindOf("Refrigerator"))).toBe(true);
    expect(categoryOf(999)).toBeNull();
  });

  it("knows what is too big, or too fixed, to hold or wear", () => {
    for (const name of ["Person", "Notepaper", "Car", "Truck", "Chair", "Desk", "Street Lights", "Fire Hydrant", "Stop Sign", "Blackboard/Whiteboard", "Ladder", "Hoverboard"] as const) expect(isPortable(kindOf(name))).toBe(false);
    for (const name of ["Watch", "Sneakers", "Cup", "Book", "Wallet/Purse", "Guitar"] as const) expect(isPortable(kindOf(name))).toBe(true);
    // Not known well enough to look for on a person.
    expect(canBeHeld(kindOf("Book"))).toBe(false);
  });

  it("takes two words for a car as one kind, but not two other things", () => {
    expect(alike(kindOf("Car"), kindOf("SUV"))).toBe(true);
    expect(alike(kindOf("Cup"), kindOf("Lamp"))).toBe(false);
    expect(alike(kindOf("Book"), kindOf("Flag"))).toBe(false);
  });
});
