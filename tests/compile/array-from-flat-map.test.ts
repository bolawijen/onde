import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
import { bufferLength, getBuffer } from "../../node_modules/codegen/tables";

test("Array.from copies a runtime Array", () => {
  const ctx = compile("let source = [1, 2]; let copied = Array.from(source);");
  const copied = getBuffer("copied", ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bufferLength(copied, ctx)).toBe(2);
});

test("Array.from copies an array literal", () => {
  const ctx = compile("let copied = Array.from([5, 6]);");
  const copied = getBuffer("copied", ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bufferLength(copied, ctx)).toBe(2);
});

test("Array.from accepts an identity mapper", () => {
  const ctx = compile("let source = [5, 6]; let copied = Array.from(source, value => value);");
  const copied = getBuffer("copied", ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bufferLength(copied, ctx)).toBe(2);
});

test("Array.flatMap identity mapper returns the flattened length", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let flattened = source.flatMap(value => value);
    process.exit(flattened.length);
  `);
  expect(result.exitCode).toBe(4);
});

test("Array.flatMap preserves the first scalar value", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let flattened = source.flatMap(value => value);
    process.exit(flattened[0]);
  `);
  expect(result.exitCode).toBe(1);
});

test("Array.flatMap copies the first nested element", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let flattened = source.flatMap(value => value);
    process.exit(flattened[1]);
  `);
  expect(result.exitCode).toBe(2);
});

test("Array.flatMap copies the second nested element", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let flattened = source.flatMap(value => value);
    process.exit(flattened[2]);
  `);
  expect(result.exitCode).toBe(3);
});

test("Array.flatMap preserves the final scalar value", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let flattened = source.flatMap(value => value);
    process.exit(flattened[3]);
  `);
  expect(result.exitCode).toBe(4);
});
