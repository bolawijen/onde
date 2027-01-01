import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

test("selfhost parser expands a direct nested array spread", () => {
  const ctx = compile("let values = [1, ...[2, 3], 4];");
  const valuesId = readIntern("values", ctx);
  expect(ctx.currentParseContext!.arrayVars[valuesId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[valuesId]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array lowering expands nested array literal spreads recursively", () => {
  const ctx = compile("let values = [0, ...[1, ...[2, 3]], 4];");
  const valuesId = readIntern("values", ctx);

  expect(ctx.currentParseContext!.arrayVars[valuesId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[valuesId]).toBe(5);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("empty nested array spread contributes no elements", () => {
  const ctx = compile("let values = [1, ...[], 2];");
  const valuesId = readIntern("values", ctx);

  expect(ctx.currentParseContext!.arrayVars[valuesId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[valuesId]).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array spread from a runtime identifier is rejected instead of miscompiled", () => {
  const ctx = compile("let source = [1, 2]; let values = [...source];");
  const valuesId = readIntern("values", ctx);

  expect(ctx.currentParseContext!.arrayVars[valuesId]).not.toBe(1);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(Array.from(ctx.warnings)[0]).toContain("requires a nested array literal source");
});

test("for-of expands nested array literal spreads in iteration order", () => {
  const ctx = compile(
    "let sum = 0; for (const value of [1, ...[2, ...[3]], 4]) { sum += value; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("for-of rejects runtime identifier spreads instead of dropping them", () => {
  const ctx = compile(
    "let source = [1, 2]; let sum = 0; for (const value of [...source]) { sum += value; }",
  );

  expect(Array.from(ctx.warnings)).not.toEqual([]);
});
