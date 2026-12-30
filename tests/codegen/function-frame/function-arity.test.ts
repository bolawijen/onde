import { expect, test } from "bun:test";
import { compileStage0 } from "../../support/stage0";

test("Stage0 records a function's supported parameter list", async () => {
  const ctx = await compileStage0("function sum(left, right) { return left + right; }");
  expect(ctx.funcParamStarts).toEqual([0]);
  expect(ctx.funcParamCounts).toEqual([2]);
});

test("Stage0 keeps parameter records separate across functions", async () => {
  const ctx = await compileStage0(
    "function first(value) { return value; } function second(left, right) { return left + right; }",
  );
  expect(ctx.funcParamStarts).toEqual([0, 1]);
  expect(ctx.funcParamCounts).toEqual([1, 2]);
});
