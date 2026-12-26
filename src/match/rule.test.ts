import { describe, expect, it } from "vitest";
import type { TwinState } from "@/catalogue/types";
import { decide, limits, type Candidate } from "./rule";

const look = (id: string, photo: number, score: number, twins: TwinState = "none"): Candidate => ({ item: { id, category: "phone", maker: "Acme", model: id, versions: [] }, twins, photo, score });
const answer = (...candidates: Candidate[]) => {
  const result = decide(candidates);
  return result.answer === "known" ? result.item.id : result.choices.map((item) => item.id);
};

describe("the matching rule (S3.1, S3.5)", () => {
  const { photo, lead, choice } = limits;

  it("answers when the best look is close, clearly ahead and has no twin", () => {
    expect(answer(look("a", photo, 1), look("b", 0.7, 1 - lead - 0.001))).toBe("a");
    expect(answer(look("a", photo, 1))).toBe("a");
  });

  it("compares three digits, because the database is off in the fifth", () => {
    expect(answer(look("a", photo - 0.0004, 1), look("b", choice - 0.0004, 1 - lead + 0.0004))).toBe("a");
    expect(answer(look("a", photo - 0.0006, 1))).toEqual(["a"]);
    expect(answer(look("a", photo, 1), look("b", choice, 1 - lead + 0.0006))).toEqual(["a", "b"]);
    expect(answer(look("a", photo, 1, "unknown"), look("b", choice - 0.0006, 0.5))).toEqual(["a"]);
  });

  it("gives choices when the best look is not close enough, whatever its name says", () => {
    expect(answer(look("a", photo - 0.001, 5), look("b", 0.7, 1))).toEqual(["a", "b"]);
  });

  it("gives choices when the next look is too near", () => {
    expect(answer(look("a", 0.95, 1), look("b", 0.94, 1 - lead + 0.001))).toEqual(["a", "b"]);
  });

  it("gives choices when a fitting name hides another look with a better photo", () => {
    expect(answer(look("a", 0.78, 0.78 + 0.35), look("b", 0.95, 0.95 + 0.05))).toEqual(["a", "b"]);
  });

  it("requires the best photo to be ahead by the limit, rounded to three digits", () => {
    const { ahead } = limits;
    expect(answer(look("a", 0.9, 1), look("b", 0.9 - ahead, 1 - lead))).toBe("a");
    expect(answer(look("a", 0.9, 1), look("b", 0.9 - ahead + 0.0004, 1 - lead))).toBe("a");
    expect(answer(look("a", 0.9, 1), look("b", 0.9 - ahead + 0.0006, 1 - lead))).toEqual(["a", "b"]);
  });

  it("checks photos of later candidates too, not only the second by score", () => {
    expect(answer(look("a", 0.85, 1.2), look("b", 0.7, 1.0), look("c", 0.86, 0.9))).toEqual(["a", "b", "c"]);
    expect(answer(look("a", 0.85, 1.2), look("b", 0.7, 1.0), look("c", 0.7, 0.95), look("d", 0.86, 0.9))).toEqual(["a", "b", "c"]);
  });

  it.each(["present", "unknown"] as const)("gives choices when a twin is %s", (twins) => {
    expect(answer(look("a", 0.95, 2, twins), look("b", 0.7, 1))).toEqual(["a", "b"]);
  });

  it("shows at most three choices, and none that look nothing like it", () => {
    expect(answer(look("a", 0.7, 1), look("b", choice, 0.9), look("c", choice - 0.001, 0.8), look("d", 0.7, 0.7), look("e", 0.7, 0.6))).toEqual(["a", "b", "d"]);
    expect(answer(look("a", 0.2, 0.3))).toEqual([]);
    expect(answer()).toEqual([]);
  });
});
