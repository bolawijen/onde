import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 TypeScript parser recognizes the nullish coalescing operator", () => {
  const file = parseStage0("const value = input ?? 42;");
  const statement = file.statements[0] as ts.VariableStatement;
  const expression = statement.declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.QuestionQuestionToken);
});

test("Stage0 TypeScript parser preserves the nullish fallback expression", () => {
  const file = parseStage0("const value = input ?? fallback;");
  const statement = file.statements[0] as ts.VariableStatement;
  const expression = statement.declarationList.declarations[0].initializer as ts.BinaryExpression;
  expect(expression.right.kind).toBe(ts.SyntaxKind.Identifier);
});
