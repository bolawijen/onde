import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 lowers a boolean literal condition", () => {
  const ctx = compileStage0("if (true) { const value = 1; }");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers a boolean comparison condition", () => {
  const ctx = compileStage0("const left = 1; if (left < 2) { const value = 3; }");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
