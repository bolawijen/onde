import { expect, test } from "bun:test";
import { compile } from "../harness";

function resultImmediate(source: string): number {
  const ctx = compile(source);
  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBe(6);
  return ctx.instructs.buffer[2];
}

test("native Number.isSafeInteger folds integer constants", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(42);")).toBe(1);
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740991);")).toBe(1);
});

test("native Number.isSafeInteger returns false for non-integers and non-number values", () => {
  for (const source of [
    "let result = Number.isSafeInteger();",
    'let result = Number.isSafeInteger("42");',
    "let result = Number.isSafeInteger(true);",
    "let result = Number.isSafeInteger(1.5);",
  ]) expect(resultImmediate(source)).toBe(0);
});

test("native Number.isSafeInteger checks both safe-integer boundaries", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740992);")).toBe(0);
  expect(resultImmediate("let result = Number.isSafeInteger(-9007199254740991);")).toBe(1);
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740991 + 1);")).toBe(0);
});

test("native Number.isSafeInteger checks integer variables and arithmetic", () => {
  for (const source of [
    "let value = 42; let result = Number.isSafeInteger(value);",
    "let value = 9007199254740991; let result = Number.isSafeInteger(value + 1);",
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(6);
  }
});

test("native Number.isSafeInteger rejects values with known non-number types", () => {
  for (const source of [
    "let value = true; let result = Number.isSafeInteger(value);",
    "let value = 1.5; let result = Number.isSafeInteger(value);",
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings.some((warning) => warning.includes("CallExpression"))).toBe(true);
  }
});
