import { expect, test } from "bun:test";
import { compile } from "../harness";

function containsBytes(bytes: Uint8Array, sequence: number[]): boolean {
  return bytes.some((_value, start) =>
    start + sequence.length <= bytes.length && sequence.every((value, offset) => bytes[start + offset] === value),
  );
}

function resultImmediate(source: string): number {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBe(15);
  return ctx.instructs.buffer[2];
}

test("source Number.isSafeInteger folds integer constants", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(42);")).toBe(1);
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740991);")).toBe(1);
});

test("source Number.isSafeInteger returns false for non-integers and non-number values", () => {
  for (const source of [
    "let result = Number.isSafeInteger();",
    'let result = Number.isSafeInteger("42");',
    "let result = Number.isSafeInteger(true);",
    "let result = Number.isSafeInteger(1.5);",
  ]) expect(resultImmediate(source)).toBe(0);
});

test("source Number.isSafeInteger checks both safe-integer boundaries", () => {
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740992);")).toBe(0);
  expect(resultImmediate("let result = Number.isSafeInteger(-9007199254740991);")).toBe(1);
  expect(resultImmediate("let result = Number.isSafeInteger(9007199254740991 + 1);")).toBe(0);
});

test("source Number.isSafeInteger checks integer variables and arithmetic", () => {
  for (const source of [
    "let value = 42; let result = Number.isSafeInteger(value);",
    "let value = 9007199254740991; let result = Number.isSafeInteger(value + 1);",
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(6);
    const emitted = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    expect(containsBytes(emitted, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x1f, 0x00])).toBe(true);
    expect(containsBytes(emitted, [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0xe0, 0xff])).toBe(true);
  }
});

test("source Number.isSafeInteger rejects values with known non-number types", () => {
  for (const source of [
    "let value = true; let result = Number.isSafeInteger(value);",
    "let value = 1.5; let result = Number.isSafeInteger(value);",
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings).some((warning) => warning.includes("CallExpression"))).toBe(true);
  }
});
