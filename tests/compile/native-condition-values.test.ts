import { expect, test } from "bun:test";
import { compile } from "../harness";

test("native if conditions accept truthy value expressions", () => {
  const ctx = compile("if (1 + 2) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if conditions accept negated value expressions", () => {
  const ctx = compile("if (!(1 + 2)) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if comparisons lower arithmetic expressions on the left", () => {
  const ctx = compile("let left = 1; let right = 2; if (left + right > 2) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if comparisons lower arithmetic expressions on the right", () => {
  const ctx = compile("let left = 1; let right = 2; if (3 < left + right) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower logical OR with short-circuit branches", () => {
  const ctx = compile("let left = 1; let right = 2; if (left > right || right > left) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower logical AND with short-circuit branches", () => {
  const ctx = compile("let left = 1; let right = 2; if (left < right && right > left) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower nested logical expressions", () => {
  const ctx = compile("let value = 1; if ((value > 0 || value < -1) && value !== 2) { let result = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower safe-integer checks over object length properties", () => {
  const ctx = compile("const values = { length: 3 }; if (!Number.isSafeInteger(values.length) || values.length > 4) { let result = 1; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower safe-integer checks over nested returned object lengths", () => {
  const ctx = compile("function make() { return { instructs: { length: 3 }, internPool: { length: 4 } }; } const context = make(); if (!Number.isSafeInteger(8 + context.instructs.length + context.internPool.length) || 8 + context.instructs.length + context.internPool.length > 0xffffffff) { let result = 1; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
