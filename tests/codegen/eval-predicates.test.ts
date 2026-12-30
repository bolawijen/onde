import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { parseStage0 } from "../support/stage0";

test("boolean conditions lower comparisons", () => {
  const ctx = compile("const value = 1 < 2; if (value) { const result = 3; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("null comparison lowers to a boolean result", () => {
  const ctx = compile("const value = null; const isNull = value === null;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("string literals lower as truthy condition operands", () => {
  const ctx = compile('if ("ready") { const value = 1; }');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Stage0 parser preserves static in-operator syntax", () => {
  const file = parseStage0('"ready" in { ready: true };');
  const expression = (file.statements[0] as ts.ExpressionStatement).expression as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.InKeyword);
});

test("Stage0 parser preserves dynamic in-operator syntax", () => {
  const file = parseStage0("key in { ready: true };");
  const expression = (file.statements[0] as ts.ExpressionStatement).expression as ts.BinaryExpression;
  expect(expression.operatorToken.kind).toBe(ts.SyntaxKind.InKeyword);
});
