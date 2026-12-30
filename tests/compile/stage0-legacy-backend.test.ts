import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compileStage0, parseStage0 } from "../support/stage0";

test("Stage0 lowers numeric arithmetic through its AST backend", () => {
  const ctx = compileStage0("const value = 1 + 2;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 lowers a function call and return", () => {
  const ctx = compileStage0("function add(a: number, b: number) { return a + b; } add(1, 2);");
  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 parser preserves if statements with comparison conditions", () => {
  const file = parseStage0("if (left < right) { const value = 1; }");
  const statement = file.statements[0] as ts.IfStatement;
  expect(statement.kind).toBe(ts.SyntaxKind.IfStatement);
  expect((statement.expression as ts.BinaryExpression).operatorToken.kind).toBe(ts.SyntaxKind.LessThanToken);
});
