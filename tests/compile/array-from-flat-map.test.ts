import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
import { bufferLength, getBuffer } from "../../node_modules/codegen/tables";

test("Array.from copies array literals and runtime Arrays, including an identity mapper", () => {
  const ctx = compile(`
    let source = [1, [2, 3], 4];
    let copied = Array.from(source);
    let literalCopy = Array.from([5, 6]);
    let mappedCopy = Array.from(source, value => value);
  `);
  const source = getBuffer("source", ctx);
  const copied = getBuffer("copied", ctx);
  const literalCopy = getBuffer("literalCopy", ctx);
  const mappedCopy = getBuffer("mappedCopy", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bufferLength(source, ctx)).toBe(3);
  expect(bufferLength(copied, ctx)).toBe(3);
  expect(bufferLength(literalCopy, ctx)).toBe(2);
  expect(bufferLength(mappedCopy, ctx)).toBe(3);
});

test("Array.flatMap identity mapper flattens one Array level at runtime", async () => {
  const result = await compileAndRun(`
    let source = [1, [2, 3], 4];
    let copied = Array.from(source);
    let flattened = source.flatMap(value => value);
    if (copied.length == 3 && copied[1][0] == 2 && copied[1][1] == 3 &&
        flattened.length == 4 && flattened[0] == 1 && flattened[1] == 2 &&
        flattened[2] == 3 && flattened[3] == 4) process.exit(82);
    process.exit(83);
  `);
  expect(result.exitCode).toBe(82);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});
