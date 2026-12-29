import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 lowers logical AND in an if condition", () => {
  const ctx = compileStage0("if (left && right) { const value = 1; }");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers logical OR in an if condition", () => {
  const ctx = compileStage0("if (left || right) { const value = 1; }");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers nested logical conditions", () => {
  const ctx = compileStage0("if ((left && right) || other) { const value = 1; }");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
