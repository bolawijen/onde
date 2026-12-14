import { nodeLength } from "../../src/parser/ast";
import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";
import { parentIndices } from "../harness";

describe("parse:if statements", () => {
  test("stores the condition and body as children", () => {
    const ast = parse(toBytes("if (true);"));
    expect(Array.from(ast.kinds)).toEqual([
      SyntaxKind.SourceFile, SyntaxKind.IfStatement, SyntaxKind.TrueKeyword,
      SyntaxKind.EmptyStatement,
    ]);
    expect(parentIndices(ast)).toEqual([-1, 0, 1, 1]);
    expect(ast.firstChildren[1]).toBe(2);
    expect(ast.nextSiblings[2]).toBe(3);
    expect(nodeLength(ast, 1)).toBe(10);
  });
});
