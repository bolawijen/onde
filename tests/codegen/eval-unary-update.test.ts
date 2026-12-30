import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { parseStage0 } from "../support/stage0";

test("postfix increment lowers a numeric binding", () => {
  const ctx = compile("let value = 1; const previous = value++;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("postfix decrement lowers a numeric binding", () => {
  const ctx = compile("let value = 1; const previous = value--;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Stage0 parser recognizes prefix increment", () => {
  const file = parseStage0("++value;");
  const expression = (file.statements[0] as ts.ExpressionStatement).expression as ts.PrefixUnaryExpression;
  expect(expression.operator).toBe(ts.SyntaxKind.PlusPlusToken);
});

test("Stage0 parser recognizes prefix decrement", () => {
  const file = parseStage0("--value;");
  const expression = (file.statements[0] as ts.ExpressionStatement).expression as ts.PrefixUnaryExpression;
  expect(expression.operator).toBe(ts.SyntaxKind.MinusMinusToken);
});
