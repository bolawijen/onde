import { expect, test } from "bun:test";
import { compileStage0 } from "../support/stage0";

test("Stage0 reads a property from an object literal", async () => {
  const ctx = await compileStage0("const record = { value: 42 }; const result = record.value;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 writes a property on an object binding", async () => {
  const ctx = await compileStage0("let record = { value: 1 }; record.value = 2;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 reads an indexed array element", async () => {
  const ctx = await compileStage0("const values = [10, 20, 30]; const result = values[1];");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 writes an indexed array element", async () => {
  const ctx = await compileStage0("const values = [10, 20, 30]; values[1] = 7;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers a typed-array indexed read", async () => {
  const ctx = await compileStage0("const values = new Uint16Array(4); const result = values[1];");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
