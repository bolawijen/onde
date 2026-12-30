import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { parseStage0 } from "../support/stage0";

test("string literals initialize runtime string values", () => {
  const ctx = compile('const message = "hello";');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("argv string receivers lower startsWith", () => {
  const ctx = compile('const message = Bun.argv[2]; const starts = message.startsWith("run");');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 parser recognizes interpolated templates", () => {
  const file = parseStage0('const message = `hello ${name}`;');
  const expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.TemplateExpression;
  expect(expression.kind).toBe(ts.SyntaxKind.TemplateExpression);
});

test("Stage0 parser recognizes string method calls", () => {
  const file = parseStage0('const matches = value.startsWith("run");');
  const call = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.CallExpression;
  expect(call.expression.kind).toBe(ts.SyntaxKind.PropertyAccessExpression);
});
