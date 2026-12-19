import { expect, test } from "bun:test";
import { argvIndex, stringLiteralValue } from "../../src/node_modules/compiler/eval-strings";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { parse } from "../harness";

function node(source: string, kind: SyntaxKind): { ast: ReturnType<typeof parse>; index: number } {
  const ast = parse(source);
  return { ast, index: ast.kinds.findIndex((nodeKind) => nodeKind === kind) };
}

test("argv analysis recognizes supported Bun argv indexes", () => {
  const { ast, index } = node("const value = Bun.argv[2];", SyntaxKind.ElementAccessExpression);
  expect(argvIndex(ast, index)).toBe(2);
  const unsupported = node("const value = Bun.argv[1];", SyntaxKind.ElementAccessExpression);
  expect(argvIndex(unsupported.ast, unsupported.index)).toBeUndefined();
});

test("string literal analysis extracts quoted text", () => {
  const { ast, index } = node('const value = "hello";', SyntaxKind.StringLiteral);
  expect(stringLiteralValue(ast, index)).toBe("hello");
  const numeric = node("const value = 42;", SyntaxKind.NumericLiteral);
  expect(stringLiteralValue(numeric.ast, numeric.index)).toBeUndefined();
});
