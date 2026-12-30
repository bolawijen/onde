import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser preserves numeric conditional branches", () => {
  const file = parseStage0("const value = flag ? 1 : 2;");
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ConditionalExpression;
  expect(expression.kind).toBe(ts.SyntaxKind.ConditionalExpression);
  expect(expression.whenTrue.kind).toBe(ts.SyntaxKind.NumericLiteral);
});

test("Stage0 parser preserves nested conditional expressions", () => {
  const file = parseStage0("const value = outer ? (inner ? 1 : 2) : 3;");
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ConditionalExpression;
  expect(expression.whenTrue.kind).toBe(ts.SyntaxKind.ParenthesizedExpression);
});

test("Stage0 parser preserves string conditional branches", () => {
  const file = parseStage0('const value = flag ? "yes" : "no";');
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ConditionalExpression;
  expect(expression.whenFalse.kind).toBe(ts.SyntaxKind.StringLiteral);
});

test("Stage0 parser preserves optional parameter declarations", () => {
  const file = parseStage0("function valid(value?: string) {}");
  const fn = file.statements[0] as ts.FunctionDeclaration;
  expect(fn.parameters[0].questionToken?.kind).toBe(ts.SyntaxKind.QuestionToken);
});

test("Stage0 parser preserves string-valued function conditions", () => {
  const file = parseStage0("function valid(value: string) { if (value) return 1; return 0; }");
  const fn = file.statements[0] as ts.FunctionDeclaration;
  expect(fn.body?.statements[0].kind).toBe(ts.SyntaxKind.IfStatement);
});
