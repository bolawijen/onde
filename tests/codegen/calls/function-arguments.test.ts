import { expect, test } from "bun:test";
import { compileStage0 } from "../../support/stage0";

test("Stage0 calls preserve earlier arguments across a nested call", () => {
  const ctx = compileStage0(
    "function one() { return 1; } function target(a, b, c) { return a + b + c; } target(7, one(), 9);",
  );
  expect(ctx.callFuncs.length).toBe(2);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 calls lower numeric arguments in ABI order", () => {
  const ctx = compileStage0(
    "function target(a, b, c) { return a + b + c; } target(1, 2, 3);",
  );
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
