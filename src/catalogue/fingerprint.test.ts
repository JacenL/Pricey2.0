import { expect, it } from "vitest";
import { storedFingerprint } from "./fingerprint";

it.each([["too few", [1]], ["nothing but zeros", Array(512).fill(0)], ["a missing number", [NaN, ...Array(511).fill(1)]], ["an endless number", [Infinity, ...Array(511).fill(1)]]])("refuses %s", (_, numbers) => {
  expect(() => storedFingerprint(numbers)).toThrow("not a fingerprint");
});
