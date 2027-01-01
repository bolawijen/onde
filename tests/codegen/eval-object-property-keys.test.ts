import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { parseStage0 } from "../support/stage0";

test("numeric object keys are normalized into property slots", () => {
  const ctx = compile('const record = { 1: "one" };');
  const id = readIntern("record", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[id];
  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("equivalent numeric and string keys use one last-write-wins slot", () => {
  const ctx = compile('const record = { 1: "first", "1": "last" };');
  const id = readIntern("record", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[id];
  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Stage0 parser preserves computed string property access", () => {
  const file = parseStage0('const value = record["value"];');
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ElementAccessExpression;
  expect(expression.argumentExpression?.kind).toBe(ts.SyntaxKind.StringLiteral);
});

test("Stage0 parser preserves object shorthand properties", () => {
  const file = parseStage0("const value = 42; const record = { value };");
  const record = (file.statements[1] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ObjectLiteralExpression;
  expect(record.properties[0].kind).toBe(ts.SyntaxKind.ShorthandPropertyAssignment);
});
