import { expect, test } from "bun:test";
import { compileStage0 } from "../../support/stage0";

test("Stage0 records a function's supported parameter list", () => {
  const ctx = compileStage0("function sum(left, right) { return left + right; }");
  expect(ctx.funcParams).toHaveLength(1);
  expect(ctx.funcParams[0]).toHaveLength(2);
});

test("Stage0 keeps parameter records separate across functions", () => {
  const ctx = compileStage0(
    "function first(value) { return value; } function second(left, right) { return left + right; }",
  );
  expect(ctx.funcParams).toHaveLength(2);
  expect(ctx.funcParams[0]).toHaveLength(1);
  expect(ctx.funcParams[1]).toHaveLength(2);
});
