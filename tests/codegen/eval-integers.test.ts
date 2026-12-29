import { expect, test } from "bun:test";
import { readIntern } from "../../node_modules/codegen/name";
import { compile } from "../harness";

test("integer arithmetic retains integer binding metadata", () => {
  const ctx = compile("const value = 1 + 2;");
  const id = readIntern("value", ctx);
  expect(ctx.integerVars[id]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("fractional values are not marked as integer bindings", () => {
  const ctx = compile("const value = 1.5;");
  const id = readIntern("value", ctx);
  expect(ctx.integerVars[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("integer function parameters retain annotated number metadata", () => {
  const ctx = compile("function increment(value: number) { return value + 1; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcParamCounts).toEqual([1]);
});

test("integer arrays retain eight-byte element storage", () => {
  const ctx = compile("const values = [1, 2, 3];");
  const id = readIntern("values", ctx);
  expect(ctx.bufferSizes[id]).toBe(8);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
