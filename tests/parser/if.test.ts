import { nodeLength } from "../../node_modules/ast";
import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { parse } from "../../node_modules/parser/parse";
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


test("stores an else branch after the then body", () => {
  const ast = parse(toBytes("if (flag) left(); else right();"));
  const branch = ast.firstChildren[0];
  const condition = ast.firstChildren[branch];
  const thenBody = ast.nextSiblings[condition];
  const elseBody = ast.nextSiblings[thenBody];
  expect(ast.kinds[branch]).toBe(SyntaxKind.IfStatement);
  expect(ast.kinds[thenBody]).toBe(SyntaxKind.ExpressionStatement);
  expect(ast.kinds[elseBody]).toBe(SyntaxKind.ExpressionStatement);
});

test("parses nested else-if branches", () => {
  const ast = parse(toBytes("if (a) left(); else if (b) middle(); else right();"));
  const outer = ast.firstChildren[0];
  const outerCondition = ast.firstChildren[outer];
  const outerElse = ast.nextSiblings[ast.nextSiblings[outerCondition]];
  expect(ast.kinds[outerElse]).toBe(SyntaxKind.IfStatement);
  const innerCondition = ast.firstChildren[outerElse];
  expect(ast.kinds[ast.nextSiblings[ast.nextSiblings[innerCondition]]]).toBe(SyntaxKind.ExpressionStatement);
});
