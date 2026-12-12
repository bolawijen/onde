import { test, expect } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";

describe("parse:if statements", () => {
  test("stores the condition and body as children", () => {
    const ast = parse(toBytes("if (true);"));
    expect(ast.kinds).toEqual([
      SyntaxKind.SourceFile, SyntaxKind.IfStatement, SyntaxKind.TrueKeyword,
      SyntaxKind.EmptyStatement,
    ]);
    expect(ast.parents).toEqual([-1, 0, 1, 1]);
    expect(ast.firstChildren[1]).toBe(2);
    expect(ast.nextSiblings[2]).toBe(3);
    expect(ast.lengths[1]).toBe(10);
  });
});
