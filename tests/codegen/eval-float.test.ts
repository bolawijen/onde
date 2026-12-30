import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser preserves fractional numeric literals", () => {
  const file = parseStage0("const value = 1.5;");
  const value = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.NumericLiteral;
  expect(value.text).toBe("1.5");
});

test("Stage0 parser normalizes exponent value but retains source spelling", () => {
  const file = parseStage0("const value = 1.25e2;");
  const value = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.NumericLiteral;
  expect(value.text).toBe("125");
  expect(file.text.slice(ts.skipTrivia(file.text, value.pos), value.end)).toBe("1.25e2");
});

test("Stage0 parser preserves floating compound assignments", () => {
  const file = parseStage0("value += 1.5;");
  const expression = (file.statements[0] as ts.ExpressionStatement).expression as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.PlusEqualsToken);
});
