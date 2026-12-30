import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser preserves logical AND operands", () => {
  const file = parseStage0("const value = left && right;");
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.AmpersandAmpersandToken);
});

test("Stage0 parser preserves logical OR operands", () => {
  const file = parseStage0("const value = left || right;");
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.BarBarToken);
});

test("Stage0 parser preserves nullish coalescing operands", () => {
  const file = parseStage0("const value = input ?? fallback;");
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.QuestionQuestionToken);
});
