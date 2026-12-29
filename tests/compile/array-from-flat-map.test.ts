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

test("Array.flatMap identity mapper flattens one Array level", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let flattened = source.flatMap(value => value);
    if (flattened.length == 4 && flattened[0] == 1 && flattened[1] == 2 &&
        flattened[2] == 3 && flattened[3] == 4) process.exit(82);
    process.exit(83);
  `);
  expect(result.exitCode).toBe(82);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});
