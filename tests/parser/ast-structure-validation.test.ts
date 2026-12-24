import { test, expect } from "bun:test";
import { validateAstTable } from "../../node_modules/ast";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

test("validates a well-formed AST child graph", () => {
  const ast = parse(toBytes("const value = 1;"));
  expect(() => validateAstTable(ast)).not.toThrow();
});

test("rejects a cyclic sibling link before compiler traversal", () => {
  const ast = parse(toBytes("const value = 1;"));
  const firstStatement = ast.firstChildren[0];
  ast.nextSiblings[firstStatement] = firstStatement;
  expect(() => validateAstTable(ast)).toThrow(/linked more than once/);
});

test("rejects a child index outside the AST node table", () => {
  const ast = parse(toBytes("const value = 1;"));
  ast.firstChildren[0] = ast.nodeCount[0];
  expect(() => validateAstTable(ast)).toThrow(/outside the node table/);
});

test("rejects a negative AST node count before traversal", () => {
  const ast = parse(toBytes("const value = 1;"));
  ast.nodeCount[0] = -1;
  expect(() => validateAstTable(ast)).toThrow("AST table has invalid structural columns");
});


test("rejects cycles without a parent column", () => {
  const ast = parse(toBytes("const value = 1;"));
  const child = ast.firstChildren[0];
  ast.firstChildren[child] = 0;
  expect(() => validateAstTable(ast)).toThrow(/cycle|linked more than once/);
});
