import { expect, test } from "bun:test";
import createContext from "../../src/codegen/context";
import { isIntegerExpression } from "../../src/codegen/eval-integers";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

function expressionIndex(source: string, kind: SyntaxKind): { ast: ReturnType<typeof parse>; index: number } {
  const ast = parse(source);
  return { ast, index: ast.kinds.findIndex((nodeKind) => nodeKind === kind) };
}

test("integer analysis accepts safe integer arithmetic", () => {
  const { ast, index } = expressionIndex("const value = 1 + 2 * 3;", SyntaxKind.BinaryExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, createContext())).toBe(true);
});

test("integer analysis rejects fractional arithmetic", () => {
  const { ast, index } = expressionIndex("const value = 1.5 + 2;", SyntaxKind.BinaryExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, createContext())).toBe(false);
});

test("integer analysis recognizes length properties", () => {
  const { ast, index } = expressionIndex("const value = input.length;", SyntaxKind.PropertyAccessExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, createContext())).toBe(true);
});
