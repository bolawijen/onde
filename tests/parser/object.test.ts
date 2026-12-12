import { test, expect } from "bun:test";
import { parse } from "../harness";
import { SyntaxKind } from "../../src/parser/syntax";


describe("parser:object", () => {
  test("links nested property access nodes", () => {
    const { kinds, parents, indexOf } = parse("process.env.NODE_ENV;");
    expect(kinds.length).toBe(7)
    expect(kinds).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.Identifier,               // "process",
      SyntaxKind.Identifier,               // "env",
      SyntaxKind.PropertyAccessExpression, // "process.env",
      SyntaxKind.Identifier,               // "NODE_ENV",
      SyntaxKind.PropertyAccessExpression, // "process.env.NODE_ENV",
    ]);
    expect(parents).toEqual([-1, 0, 4, 4, 6, 6, 1]);
    expect(indexOf.Identifier("process")).toBe(0);
    expect(indexOf.Identifier("env")).toBe(8);
    expect(indexOf.Identifier("NODE_ENV")).toBe(12);
  });

  test("parses an object literal expression", () => {
    const { kinds, parents, indexOf } = parse("({ a: 1, s: 2, d: 3 });");
    expect(kinds).toEqual([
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
    expect(parents).toEqual([-1, 0, 12, 2, 3, 3, 2, 6, 6, 2, 9, 9, 1]);
    expect(indexOf.Identifier("a")).toBe(3);
    expect(indexOf.Identifier("s")).toBe(9);
    expect(indexOf.Identifier("d")).toBe(15);
  });
});
