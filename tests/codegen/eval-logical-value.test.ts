import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser represents logical AND expressions", () => {
  const file = parseStage0("const value = left && right;");
  const statement = file.statements[0] as ts.VariableStatement;
  const expression = statement.declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.AmpersandAmpersandToken);
});

test("Stage0 parser represents logical OR expressions", () => {
  const file = parseStage0("const value = left || right;");
  const statement = file.statements[0] as ts.VariableStatement;
  const expression = statement.declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.BarBarToken);
});
