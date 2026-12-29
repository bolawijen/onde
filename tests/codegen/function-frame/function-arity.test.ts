import { expect, test } from "bun:test";
import { compileStage0 } from "../../support/stage0";

test("Stage0 binds function parameters from the six argument registers", () => {
  const ctx = compileStage0(
    "function sum(a, b, c, d, e, f) { return a + f; } sum(1, 2, 3, 4, 5, 6);",
  );
  expect(ctx.funcParams[0]).toHaveLength(6);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 records separate function parameter lists", () => {
  const ctx = compileStage0(
    "function first(value) { return value; } function second(left, right) { return left + right; }",
  );
  expect(ctx.funcParams).toHaveLength(2);
  expect(ctx.funcParams[0]).toHaveLength(1);
  expect(ctx.funcParams[1]).toHaveLength(2);
});
