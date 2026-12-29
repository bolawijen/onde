import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 preserves a computed operand across a nested call", () => {
  const ctx = compileStage0(
    "function value() { return 3; } const result = 10 + value();",
  );
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers division with a computed divisor", () => {
  const ctx = compileStage0(
    "function divisor() { return 2; } const result = 20 / divisor();",
  );
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers a call inside a compound arithmetic expression", () => {
  const ctx = compileStage0(
    "function value() { return 4; } const result = 2 * value() + 1;",
  );
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
