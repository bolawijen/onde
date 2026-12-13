import { nodeLength } from "../../src/parser/ast";
import { test, expect } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";
import { lastChildIndices } from "../harness";

test("records declaration nodes and source spans", () => {
  const ast = parse(toBytes("const x=7;"));
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.VariableStatement, SyntaxKind.VariableDeclaration,
    SyntaxKind.Identifier, SyntaxKind.NumericLiteral,
  ]);
  expect(Array.from(ast.starts)).toEqual([0, 0, 6, 6, 8]);
  expect(Array.from(ast.firstChildren)).toEqual([1, 2, 3, -1, -1]);
  expect(lastChildIndices(ast)).toEqual([1, 2, 4, -1, -1]);
});

test("uses a line break as a variable statement terminator", () => {
  const ast = parse(toBytes("const first = call()\nconst second = 2;"));
  const first = ast.firstChildren[0];
  const second = ast.nextSiblings[first];
  expect(ast.kinds[first]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[second]).toBe(SyntaxKind.VariableStatement);
  expect(nodeLength(ast, first)).toBe(20);
});
