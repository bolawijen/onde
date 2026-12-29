import { expect, test } from "bun:test";
import { compile } from "../harness";

test("Number.isSafeInteger folds a safe integer literal", () => {
  const ctx = compile("const valid = Number.isSafeInteger(42);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Number.isSafeInteger folds a fractional literal", () => {
  const ctx = compile("const valid = Number.isSafeInteger(4.2);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Number.isSafeInteger lowers a numeric parameter", () => {
  const ctx = compile("function valid(value: number) { return Number.isSafeInteger(value); }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Number.isSafeInteger rejects unsupported object values", () => {
  const ctx = compile("const valid = Number.isSafeInteger({ value: 42 });");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
