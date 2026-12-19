import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { parentIndices, parse } from "../harness";


describe("parser:object", () => {
  test("links nested property access nodes", () => {
    const ast = parse("process.env.NODE_ENV;");
    const { kinds, indexOf } = ast;
    expect(kinds.length).toBe(7)
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.Identifier,               // "process",
      SyntaxKind.Identifier,               // "env",
      SyntaxKind.PropertyAccessExpression, // "process.env",
      SyntaxKind.Identifier,               // "NODE_ENV",
      SyntaxKind.PropertyAccessExpression, // "process.env.NODE_ENV",
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 4, 4, 6, 6, 1]);
    expect(indexOf.Identifier("process")).toBe(0);
    expect(indexOf.Identifier("env")).toBe(8);
    expect(indexOf.Identifier("NODE_ENV")).toBe(12);
  });

  test("parses an object literal expression", () => {
    const ast = parse("({ a: 1, s: 2, d: 3 });");
    const { kinds, indexOf } = ast;
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.ObjectLiteralExpression,
      SyntaxKind.PropertyAssignment,
      SyntaxKind.Identifier,
      SyntaxKind.NumericLiteral,
      SyntaxKind.PropertyAssignment,
      SyntaxKind.Identifier,
      SyntaxKind.NumericLiteral,
      SyntaxKind.PropertyAssignment,
      SyntaxKind.Identifier,
      SyntaxKind.NumericLiteral,
      SyntaxKind.ParenthesizedExpression,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 12, 2, 3, 3, 2, 6, 6, 2, 9, 9, 1]);
    expect(indexOf.Identifier("a")).toBe(3);
    expect(indexOf.Identifier("s")).toBe(9);
    expect(indexOf.Identifier("d")).toBe(15);
  });
});


  test("parses object methods with nested statement blocks", () => {
    const ast = parse("plugin({ setup(build) { build.module('x', 'object', { log }); } });");
    expect(Array.from(ast.kinds)).toContain(SyntaxKind.ShorthandPropertyAssignment);
    expect(Array.from(ast.kinds)).toContain(SyntaxKind.ObjectLiteralExpression);
  });

  test("rejects an object method without a body", () => {
    expect(() => parse("plugin({ setup(build) });")).toThrow(/object method body/);
  });
