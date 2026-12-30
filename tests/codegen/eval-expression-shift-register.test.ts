import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 lowers division with a computed divisor", async () => {
  const ctx = await compileStage0(
    "function divisor() { return 2; } const result = 20 / divisor();",
  );
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers nested arithmetic with a call result", async () => {
  const ctx = await compileStage0(
    "function getNumber() { return 4; } const result = 2 * getNumber() + 1;",
  );
  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
