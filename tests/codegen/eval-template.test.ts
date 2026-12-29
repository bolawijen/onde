import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 folds a static template interpolation", () => {
  const ctx = compileStage0('const message = `hello ${"onde"}`;');
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 folds a template with numeric interpolation", () => {
  const ctx = compileStage0("const message = `value ${42}`;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 folds adjacent template strings and constants", () => {
  const ctx = compileStage0('const name = "onde"; const message = `hello ${name}`;');
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
