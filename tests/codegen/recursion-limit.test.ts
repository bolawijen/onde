import { expect, test } from "bun:test";
import * as ts from "typescript";
import { compile } from "../harness";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser retains nested parenthesized expressions", () => {
  const file = parseStage0("const value = (((1)));");
  let expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer;
  let depth = 0;
  while (expression?.kind === ts.SyntaxKind.ParenthesizedExpression) {
    depth++;
    expression = (expression as ts.ParenthesizedExpression).expression;
  }
  expect(depth).toBe(3);
  expect(expression?.kind).toBe(ts.SyntaxKind.NumericLiteral);
});

test("separate selfhost compile contexts retain independent source state", () => {
  const first = compile("const first = 1;");
  const second = compile("const second = 2;");
  expect(Array.from(first.warnings)).toEqual([]);
  expect(Array.from(second.warnings)).toEqual([]);
  expect(first.instructs.length).toBeGreaterThan(0);
  expect(second.instructs.length).toBeGreaterThan(0);
});
