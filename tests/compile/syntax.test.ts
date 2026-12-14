import { test, expect } from "bun:test";
import * as ts from "../../lib/typescript.js";
import { SyntaxKind, syntaxKindName } from "../../src/parser/syntax";
import { parseBuffer } from "../../src/parser/parse";

test("internal syntax IDs match the parser's TypeScript version", () => {
  for (const [name, value] of Object.entries(SyntaxKind)) {
    if (!isNaN(Number(name))) continue;
    expect(ts.SyntaxKind[name as keyof typeof ts.SyntaxKind]).toBe(value);
    expect(syntaxKindName(value as number)).toBe(String(ts.SyntaxKind[value as any]));
  }
});


test("new expressions retain their constructor call and arguments in the AST", () => {
  const ast = parseBuffer(new TextEncoder().encode("const value = new Bytes(32);"));
  const expression = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.NewExpression);

  expect(expression).toBeDefined();
  const call = ast.firstChildren[expression!];
  expect(ast.kinds[call]).toBe(SyntaxKind.CallExpression);
  const callee = ast.firstChildren[call];
  const argument = ast.nextSiblings[callee];
  expect(ast.kinds[callee]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[argument]).toBe(SyntaxKind.NumericLiteral);
});
