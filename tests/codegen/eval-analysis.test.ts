import { expect, test } from "bun:test";
import { needsRaxSave } from "../../src/node_modules/compiler/eval-analysis";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { parse } from "../harness";

function analyze(source: string, kind: SyntaxKind): boolean {
  const ast = parse(source);
  const index = ast.kinds.findIndex((nodeKind) => nodeKind === kind);
  expect(index).toBeGreaterThanOrEqual(0);
  return needsRaxSave(ast, index);
}

test("register-save analysis detects calls", () => {
  expect(analyze("const value = call(1);", SyntaxKind.CallExpression)).toBe(true);
});

test("register-save analysis detects division and modulo", () => {
  expect(analyze("const value = left / right;", SyntaxKind.BinaryExpression)).toBe(true);
  expect(analyze("const value = left % right;", SyntaxKind.BinaryExpression)).toBe(true);
});

test("register-save analysis skips simple arithmetic", () => {
  expect(analyze("const value = left + right;", SyntaxKind.BinaryExpression)).toBe(false);
});
