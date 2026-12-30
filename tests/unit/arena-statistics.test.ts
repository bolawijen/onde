import { expect, test } from "bun:test";
import { summarizeSamples } from "../../arena/statistics";

test("sample statistics report median, nearest-rank P95, MAD and CV", () => {
  const summary = summarizeSamples([1, 2, 3, 4, 100]);
  expect(summary.median).toBe(3);
  expect(summary.p95).toBe(100);
  expect(summary.mad).toBe(1);
  expect(summary.mean).toBe(22);
  expect(summary.robustCvPercent).toBeCloseTo(1.4826 / 3 * 100);
  expect(summary.noise).toBe("high");
});

test("noise levels use explicit coefficient-of-variation thresholds", () => {
  expect(summarizeSamples([99, 101]).noise).toBe("low");
  expect(summarizeSamples([95, 105]).noise).toBe("moderate");
  expect(summarizeSamples([50, 150]).noise).toBe("high");
  expect(summarizeSamples([95, 105]).robustCvPercent).toBeCloseTo(7.413);
  expect(summarizeSamples([0, 0, 1]).robustCvPercent).toBe(summarizeSamples([0, 0, 1]).cvPercent);
  const outlier = summarizeSamples([99, 100, 101, 102, 1000]);
  expect(outlier.cvPercent).toBeGreaterThan(10);
  expect(outlier.robustCvPercent).toBeLessThan(5);
  expect(outlier.noise).toBe("low");
});

test("sample statistics reject empty, negative and non-finite measurements", () => {
  expect(() => summarizeSamples([])).toThrow();
  expect(() => summarizeSamples([1, -1])).toThrow();
  expect(() => summarizeSamples([1, Number.NaN])).toThrow();
  expect(() => summarizeSamples([1, 2], 10, 5)).toThrow();
  expect(() => summarizeSamples([1, 2], NaN, 10)).toThrow();
  expect(() => summarizeSamples([1, 2], 5, Infinity)).toThrow();
});
