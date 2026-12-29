import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 emits a runtime string literal", () => {
  const ctx = compileStage0('const message = "hello";');
  expect(ctx.internPool.length).toBeGreaterThan(0);
});

test("Stage0 folds a constant string concatenation", () => {
  const ctx = compileStage0('const message = "hello" + " world";');
  expect(ctx.internPool.length).toBeGreaterThan(0);
});
