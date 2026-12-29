import { expect, test } from "bun:test";
import { compile } from "../harness";

function resultImmediate(source: string): number {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(2);
  return ctx.instructs.buffer[2];
}

test("Number.isSafeInteger folds 42 to true", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(42);")).toBe(1);
});

test("Number.isSafeInteger folds the upper safe boundary to true", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740991);")).toBe(1);
});

test("Number.isSafeInteger folds a missing argument to false", () => {
  expect(resultImmediate("let result = Number.isSafeInteger();")).toBe(0);
});

test("Number.isSafeInteger folds a string argument to false", () => {
  expect(resultImmediate('let result = Number.isSafeInteger("42");')).toBe(0);
});

test("Number.isSafeInteger folds a boolean argument to false", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(true);")).toBe(0);
});

test("Number.isSafeInteger folds a fractional argument to false", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(1.5);")).toBe(0);
});

test("Number.isSafeInteger folds the out-of-range upper boundary to false", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740992);")).toBe(0);
});

test("Number.isSafeInteger folds the lower safe boundary to true", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(-9007199254740991);")).toBe(1);
});

test("Number.isSafeInteger folds arithmetic beyond the safe boundary to false", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740991 + 1);")).toBe(0);
});

test("Number.isSafeInteger folds Infinity to false", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(Infinity);")).toBe(0);
});
