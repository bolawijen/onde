import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { nodeLength } from "../../node_modules/ast";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { toBytes } from "../harness";

test("parses switch cases, default clauses, and break statements", () => {
  const source = "switch (kind) { case 1: break; default: return 2; }";
  const ast = parse(toBytes(source));
  const statement = ast.firstChildren[0];
  const expression = ast.firstChildren[statement];
  const firstClause = ast.nextSiblings[expression];
  const secondClause = ast.nextSiblings[firstClause];

  expect(ast.kinds[statement]).toBe(SyntaxKind.SwitchStatement);
  expect(ast.kinds[firstClause]).toBe(SyntaxKind.CaseClause);
  expect(ast.kinds[secondClause]).toBe(SyntaxKind.DefaultClause);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[firstClause]]]).toBe(SyntaxKind.BreakStatement);
  expect(nodeLength(ast, statement)).toBe(source.length);
});

test("parses empty switches and empty fallthrough clauses", () => {
  for (const source of ["switch (value) {}", "switch (value) { case 1: case 2: default: }"]) {
    const ast = parse(toBytes(source));
    expect(ast.kinds[ast.firstChildren[0]]).toBe(SyntaxKind.SwitchStatement);
    expect(ast.kinds[0]).toBe(SyntaxKind.SourceFile);
  }
});

test("applies automatic semicolon insertion to break at a line boundary", () => {
  const ast = parse(toBytes("switch (value) { case 1: break\ncase 2: break; }"));
  const statement = ast.firstChildren[0];
  const firstClause = ast.nextSiblings[ast.firstChildren[statement]];
  const breakStatement = ast.nextSiblings[ast.firstChildren[firstClause]];

  expect(ast.kinds[breakStatement]).toBe(SyntaxKind.BreakStatement);
  expect(nodeLength(ast, breakStatement)).toBe("break".length);
});

test("rejects malformed switch headers and clauses", () => {
  for (const source of [
    "switch value {}",
    "switch (value) { case: break; }",
    "switch (value) { case 1 break; }",
    "switch (value) { default break; }",
    "switch (value) { default: default: }",
    "switch (value) { case 1:",
  ]) expect(() => parse(toBytes(source))).toThrow(SyntaxError);
});

test("rejects labeled break until labels are represented in the AST", () => {
  expect(() => parse(toBytes("switch (value) { case 1: break outer; }"))).toThrow("labeled break");
});
