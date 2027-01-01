import { expect, test } from "bun:test";
import * as ts from "typescript";
import { parseStage0 } from "../support/stage0";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

test("Stage0 parser preserves integer numeric literals", () => {
  const file = parseStage0("const value = 42;");
  const value = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.NumericLiteral;
  expect(value.text).toBe("42");
});

test("Stage0 parser distinguishes fractional numeric literals", () => {
  const file = parseStage0("const value = 1.5;");
  const value = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.NumericLiteral;
  expect(value.text).toBe("1.5");
});

test("integer function parameters retain annotated number metadata", () => {
  const ctx = compile("function increment(value: number) { return value + 1; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcParamCounts).toEqual([1]);
});

test("integer arrays retain eight-byte element storage", () => {
  const ctx = compile("const values = [1, 2, 3];");
  const id = readIntern("values", ctx);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(8);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
