import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser preserves nested array literal spreads", () => {
  const file = parseStage0("const values = [1, ...[2, ...[3]]];");
  const array = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ArrayLiteralExpression;
  expect(array.elements[1].kind).toBe(ts.SyntaxKind.SpreadElement);
  const nested = (array.elements[1] as ts.SpreadElement).expression as ts.ArrayLiteralExpression;
  expect(nested.elements[1].kind).toBe(ts.SyntaxKind.SpreadElement);
});

test("Stage0 parser preserves sparse array spread elements", () => {
  const file = parseStage0("const values = [...[1, , 3]];");
  const array = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ArrayLiteralExpression;
  const nested = (array.elements[0] as ts.SpreadElement).expression as ts.ArrayLiteralExpression;
  expect(nested.elements[1].kind).toBe(ts.SyntaxKind.OmittedExpression);
});

test("Stage0 parser records spread arguments in source order", () => {
  const file = parseStage0("sum(1, ...[2, 3], 4);");
  const call = (file.statements[0] as ts.ExpressionStatement).expression as ts.CallExpression;
  expect(call.arguments).toHaveLength(3);
  expect(call.arguments[1].kind).toBe(ts.SyntaxKind.SpreadElement);
});
