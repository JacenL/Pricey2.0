import { describe, expect, it } from "vitest";
import type { Client } from "../src/phone-check/client";
import { agreement, largestGap, percentile, updatesPerSecond } from "../src/phone-check/numbers";
import reference from "../src/phone-check/reference.json";
import { report } from "../src/phone-check/run";

describe("numbers", () => {
  it("finds the middle and the 95% value without changing the list", () => {
    const values = [5, 1, 4, 2, 3];
    expect(percentile(values, 0.5)).toBe(3);
    expect(percentile(values, 0.95)).toBe(5);
    expect(values).toEqual([5, 1, 4, 2, 3]);
    expect(percentile([], 0.5)).toBeNaN();
  });

  it("counts updates in each second, and shows a second with none", () => {
    expect(updatesPerSecond([1000, 1500, 1999, 3000, 9000, 500], 1000, 3)).toEqual([3, 0, 1]);
  });

  it("compares fingerprints, and never calls a broken one the same", () => {
    expect(agreement([1, 2], [2, 4])).toBeCloseTo(1);
    expect(agreement([1, 0], [0, 1])).toBe(0);
    expect(agreement([NaN, 1], [1, 1])).toBeNaN();
    expect(agreement([1], [1, 2])).toBeNaN();
  });
});

describe("largestGap", () => {
  it("finds the biggest difference, and never calls broken or missing answers equal", () => {
    expect(largestGap([1, 5], [1.5, 4])).toBe(1);
    expect(largestGap([NaN, 1], [1, 1])).toBeNaN();
    expect(largestGap([], [])).toBeNaN();
    expect(largestGap([1], [1, 2])).toBeNaN();
  });
});

describe("report", () => {
  const client = (sample: Client["sample"]): Client => ({
    where: "worker",
    loaded: { megabytes: 54.96, seconds: 8, halfPrecision: true },
    sample,
    boxes: async () => 0,
    tap: async () => [],
  });
  const measured = { seconds: [12, 9, 11], boxTimes: [80, 90], tapTimes: [120], mostBoxes: 4, brokenPrints: 0, camera: "1280 x 720" };

  it("says yes only when the phone gives the Mac's answer", () => {
    const right = report(client(reference), undefined, measured, "test");
    expect(right).toContain("Same fingerprint as the Mac: yes");
    expect(right).toContain("Same boxes as the Mac: yes");
    const flipped = { fingerprint: reference.fingerprint.map((v, i) => (i % 2 ? v : -v)), boxes: reference.boxes.map((v) => v - 1) };
    const broken = { fingerprint: reference.fingerprint.map(() => NaN), boxes: reference.boxes.map(() => NaN) };
    for (const sample of [flipped, broken]) {
      const wrong = report(client(sample), undefined, measured, "test");
      expect(wrong).toContain("Same fingerprint as the Mac: NO");
      expect(wrong).toContain("Same boxes as the Mac: NO");
    }
  });

  it("shows the middle and the worst second, and why the worker failed", () => {
    const text = report(client(reference), "no graphics chip", measured, "test");
    expect(text).toContain("Box updates per second: 11 (middle), 9 (worst)");
    expect(text).toContain("worker failed: no graphics chip");
  });
});
