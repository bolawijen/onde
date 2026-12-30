import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser recognizes block-bodied arrow functions", () => {
  const file = parseStage0("const add = (left, right) => { return left + right; };");
  const arrow = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ArrowFunction;
  expect(arrow.body.kind).toBe(ts.SyntaxKind.Block);
});

test("Stage0 parser recognizes concise arrow functions", () => {
  const file = parseStage0("const increment = (value: number) => value + 1;");
  const arrow = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ArrowFunction;
  expect(arrow.body.kind).toBe(ts.SyntaxKind.BinaryExpression);
});

test("Stage0 parser preserves nested arrow assignments", () => {
  const file = parseStage0("function outer() { const inner = () => 1; return inner(); }");
  const fn = file.statements[0] as ts.FunctionDeclaration;
  expect(fn.body?.statements[0].kind).toBe(ts.SyntaxKind.VariableStatement);
});
