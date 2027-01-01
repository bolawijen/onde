import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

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
  const id = readIntern("value", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.currentParseContext!.nullVars[id]).toBe(1);
});
