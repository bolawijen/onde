import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 lowers numeric arithmetic through its AST backend", () => {
  const ctx = compileStage0("const value = 1 + 2;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers a function call and return", () => {
  const ctx = compileStage0("function add(a: number, b: number) { return a + b; } add(1, 2);");
  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers an if statement with a comparison", () => {
  const ctx = compileStage0("if (left < right) { const value = 1; }");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
