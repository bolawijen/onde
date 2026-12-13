import { test, expect } from "bun:test";
import { parse, parentIndices } from "../harness";
import { SyntaxKind } from "../../src/parser/syntax";

describe("assignment", () => {
  test("parses an indexed target separately", () => {
    const ast = parse("patchOffsets[fd] = value;");
    const { kinds, operatorStarts, operatorLengths, indexOf } = ast;

    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.Identifier,
      SyntaxKind.Identifier,
      SyntaxKind.ElementAccessExpression,
      SyntaxKind.Identifier,
      SyntaxKind.BinaryExpression,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 4, 4, 6, 6, 1]);
    expect(operatorStarts[6]).toBe(17);
    expect(operatorLengths[6]).toBe(1);
    expect(indexOf.Identifier("value")).toBe(19);
  });

  test("parses an object property target", () => {
    const ast = parse("point.value = 1;");
    const { kinds, indexOf } = ast;
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.Identifier,
      SyntaxKind.Identifier,
      SyntaxKind.PropertyAccessExpression,
      SyntaxKind.NumericLiteral,
      SyntaxKind.BinaryExpression,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 4, 4, 6, 6, 1]);
    expect(indexOf.Identifier("value")).toBe(6);
  });

  test("parses an array entry target", () => {
    const ast = parse("items[0] = 1;");
    const { kinds } = ast;
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.Identifier,
      SyntaxKind.NumericLiteral,
      SyntaxKind.ElementAccessExpression,
      SyntaxKind.NumericLiteral,
      SyntaxKind.BinaryExpression,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 4, 4, 6, 6, 1]);
  });

  test("parses array unpack assignment", () => {
    const ast = parse("[first, second] = values;");
    const { kinds } = ast;
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.ArrayLiteralExpression,
      SyntaxKind.Identifier,
      SyntaxKind.Identifier,
      SyntaxKind.Identifier,
      SyntaxKind.BinaryExpression,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 6, 2, 2, 6, 1]);
  });

  test("parses object unpack assignment", () => {
    const ast = parse("({ first, second } = source);");
    const { kinds } = ast;
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.ExpressionStatement,
      SyntaxKind.ObjectLiteralExpression,
      SyntaxKind.ShorthandPropertyAssignment,
      SyntaxKind.Identifier,
      SyntaxKind.ShorthandPropertyAssignment,
      SyntaxKind.Identifier,
      SyntaxKind.Identifier,
      SyntaxKind.BinaryExpression,
      SyntaxKind.ParenthesizedExpression,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 8, 2, 3, 2, 5, 8, 9, 1]);
  });

  test("parses const and let declarations", () => {
    const ast = parse("const fixed = 1; let mutable = 2;");
    const { kinds, indexOf } = ast;
    expect(Array.from(kinds)).toEqual([
      SyntaxKind.SourceFile,
      SyntaxKind.VariableStatement,
      SyntaxKind.VariableDeclaration,
      SyntaxKind.Identifier,
      SyntaxKind.NumericLiteral,
      SyntaxKind.VariableStatement,
      SyntaxKind.VariableDeclaration,
      SyntaxKind.Identifier,
      SyntaxKind.NumericLiteral,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 1, 2, 2, 0, 5, 6, 6]);
    expect(indexOf.Identifier("fixed")).toBe(6);
    expect(indexOf.Identifier("mutable")).toBe(21);
  });
});
