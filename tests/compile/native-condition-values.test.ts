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
