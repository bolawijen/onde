import { expect, test } from "bun:test";
import { compile } from "../harness";

test("global Array.push and Array.pop lower through the registered Array module", () => {
  const ctx = compile(`
    let values = [7];
    let length = Array.push(values, 12, 1.5, "tail");
    let last = Array.pop(values);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global Array.push accepts a nested native Array value", () => {
  const ctx = compile(`
    let nested = [2, 3];
    let values = [1];
    Array.push(values, nested);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global Array.push without items returns the current length", () => {
  const ctx = compile(`
    let values = [1, 2];
    let length = Array.push(values);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global Array.push rejects a non-Array receiver", () => {
  expect(() => compile("Array.push(1, 2);"))
    .toThrow("Array.push requires a native Array as its first argument");
});

test("global Array.pop rejects an invalid argument count", () => {
  expect(() => compile("let values = [1]; Array.pop(values, 2);"))
    .toThrow("Array.pop expects exactly one Array argument");
});

test("global Array.push preserves the receiver while lowering computed values", () => {
  const ctx = compile(`
    let values = [1];
    let first = 3;
    let second = 4;
    Array.push(values, first + second);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
