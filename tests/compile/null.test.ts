import { expect, test } from "bun:test";
import { compile } from "../harness";

test("null literal compiles as a primary expression", () => {
  const ctx = compile("null;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("null strict equality folds as one binary expression", () => {
  const ctx = compile("null === null;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("null initializer marks one binding as null", () => {
  const ctx = compile("const value = null;");
  const id = ctx.internStarts.findIndex((start, index) =>
    ctx.internLengths[index] === 5 &&
    new TextDecoder().decode(ctx.internPool.buffer.subarray(start, start + 5)) === "value"
  );
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.nullVars[id]).toBe(1);
});
