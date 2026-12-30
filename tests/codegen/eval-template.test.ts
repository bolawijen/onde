import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 parser preserves no-substitution template literals", () => {
  const file = parseStage0("const message = `hello`;");
  const value = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer;
  expect(value?.kind).toBe(ts.SyntaxKind.NoSubstitutionTemplateLiteral);
});

test("Stage0 parser preserves interpolated template literals", () => {
  const file = parseStage0("const message = `hello ${name}`;");
  const value = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.TemplateExpression;
  expect(value.kind).toBe(ts.SyntaxKind.TemplateExpression);
  expect(value.templateSpans).toHaveLength(1);
});
