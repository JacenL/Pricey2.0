import { expect, it } from "vitest";
import { fingerprintWorks, storedFingerprint } from "./fingerprint";

const rest = (value: unknown) => Array(511).fill(value) as number[];

it.each([["too few", [1]], ["too many", [1, 1, ...rest(1)]], ["nothing but zeros", [0, ...rest(0)]], ["a missing number", [NaN, ...rest(1)]], ["an endless number", [Infinity, ...rest(1)]], ["empty values", [1, ...rest(null)]], ["words", [1, ...rest("1")]], ["a gap", Object.assign(Array(512), rest(1))]])("refuses %s, on the phone and before saving", (_, numbers) => {
  expect(fingerprintWorks(numbers, 512)).toBe(false);
  expect(() => storedFingerprint(numbers)).toThrow("not a fingerprint");
});

it.each([["ordinary", [3, ...rest(-0.4)]], ["very small", [0, ...rest(0.00001)]], ["very large", [1e308, ...rest(-1e308)]], ["one number", [0.5, ...rest(0)]]])("gives %s fingerprints length 1", (_, numbers) => {
  expect(fingerprintWorks(numbers, 512)).toBe(true);
  expect(Math.hypot(...(JSON.parse(storedFingerprint(numbers)) as number[]))).toBeCloseTo(1, 9);
});
