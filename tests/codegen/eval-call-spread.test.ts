import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

function call(source: string): ts.CallExpression {
  return (parseStage0(source).statements[0] as ts.ExpressionStatement).expression as ts.CallExpression;
}

test("Stage0 parser identifies a literal call spread", () => {
  const expression = call("sum(...[1, 2]);");
  expect(expression.arguments[0].kind).toBe(ts.SyntaxKind.SpreadElement);
});

test("Stage0 parser identifies a runtime call spread", () => {
  const expression = call("sum(...values);");
  expect(expression.arguments[0].kind).toBe(ts.SyntaxKind.SpreadElement);
});

test("Stage0 parser keeps spread arguments after positional arguments", () => {
  const expression = call("sum(1, ...values, 3);");
  expect(expression.arguments).toHaveLength(3);
  expect(expression.arguments[1].kind).toBe(ts.SyntaxKind.SpreadElement);
});
