import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 allocates storage for a numeric array literal", () => {
  const ctx = compileStage0("const values = [1, 2, 3];");
  expect(ctx.bufferSizes.length).toBeGreaterThan(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 allocates nested array literals", () => {
  const ctx = compileStage0("const values = [1, [2, 3], 4];");
  expect(ctx.bufferSizes.length).toBeGreaterThan(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 reads a fixed array index", () => {
  const ctx = compileStage0("const values = [10, 20, 30]; const selected = values[1];");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 writes a fixed array index", () => {
  const ctx = compileStage0("const values = [10, 20, 30]; values[1] = 9;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers array literals passed to function parameters", () => {
  const ctx = compileStage0("function first(values) { return values[0]; } first([7, 8]);");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
