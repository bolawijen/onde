import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { parseStage0 } from "../support/stage0";

test("Number.isSafeInteger lowers a safe integer literal", () => {
  const ctx = compile("const valid = Number.isSafeInteger(42);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 parser preserves fractional Number.isSafeInteger arguments", () => {
  const file = parseStage0("Number.isSafeInteger(4.2);");
  const call = (file.statements[0] as ts.ExpressionStatement).expression as ts.CallExpression;
  expect((call.arguments[0] as ts.NumericLiteral).text).toBe("4.2");
});

test("Number.isSafeInteger lowers a numeric parameter", () => {
  const ctx = compile("function valid(value: number) { return Number.isSafeInteger(value); }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 parser preserves object arguments to Number.isSafeInteger", () => {
  const file = parseStage0("Number.isSafeInteger({ value: 42 });");
  const call = (file.statements[0] as ts.ExpressionStatement).expression as ts.CallExpression;
  expect(call.arguments[0].kind).toBe(ts.SyntaxKind.ObjectLiteralExpression);
});
