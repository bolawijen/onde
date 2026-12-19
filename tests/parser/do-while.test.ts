import { test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/syntax";
import { nodeLength } from "../../node_modules/ast";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

test("parses do-while with an empty body and stores the condition after the body", () => {
  const source = "do ; while (true);";
  const ast = parse(toBytes(source));
  const loop = ast.firstChildren[0];
  const body = ast.firstChildren[loop];
  const condition = ast.nextSiblings[body];

  expect(ast.kinds[loop]).toBe(SyntaxKind.DoStatement);
  expect(ast.kinds[body]).toBe(SyntaxKind.EmptyStatement);
  expect(ast.kinds[condition]).toBe(SyntaxKind.TrueKeyword);
  expect(nodeLength(ast, loop)).toBe(source.length);
});

test("rejects a do body without its while condition", () => {
  expect(() => parse(toBytes("do {}"))).toThrow(/expected 'while' after do body/);
});
