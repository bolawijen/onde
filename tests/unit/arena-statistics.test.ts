import { expect, test } from "bun:test";
import { summarizeSamples } from "../../arena/statistics";

test("sample statistics report median, nearest-rank P95, MAD and CV", () => {
  const summary = summarizeSamples([1, 2, 3, 4, 100]);
  expect(summary.median).toBe(3);
  expect(summary.p95).toBe(100);
  expect(summary.mad).toBe(1);
  expect(summary.mean).toBe(22);
  expect(summary.noise).toBe("high");
});

test("noise levels use explicit coefficient-of-variation thresholds", () => {
  expect(summarizeSamples([99, 101]).noise).toBe("low");
  expect(summarizeSamples([95, 105]).noise).toBe("moderate");
  expect(summarizeSamples([50, 150]).noise).toBe("high");
});

test("sample statistics reject empty, negative and non-finite measurements", () => {
  expect(() => summarizeSamples([])).toThrow();
  expect(() => summarizeSamples([1, -1])).toThrow();
  expect(() => summarizeSamples([1, Number.NaN])).toThrow();
  expect(() => summarizeSamples([1, 2], 10, 5)).toThrow();
});
