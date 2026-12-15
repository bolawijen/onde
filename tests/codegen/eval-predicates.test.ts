import { expect, test } from "bun:test";
import * as ts from "typescript";
import { literalNullishness } from "../../src/codegen/eval-predicates";

function analyze(expression: string): boolean | undefined {
  const source = ts.createSourceFile("test.ts", `const value = ${expression};`, ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.VariableStatement;
  const declaration = statement.declarationList.declarations[0];
  return declaration.initializer ? literalNullishness(declaration.initializer) : undefined;
}

test("nullish literal analysis identifies null and undefined", () => {
  expect(analyze("null")).toBe(true);
  expect(analyze("undefined")).toBe(true);
  expect(analyze("(null)")).toBe(true);
});

test("nullish literal analysis identifies definitely non-nullish literals", () => {
  expect(analyze("\"value\"")).toBe(false);
  expect(analyze("42")).toBe(false);
  expect(analyze("[]")).toBe(false);
});

test("nullish literal analysis leaves runtime expressions unknown", () => {
  expect(analyze("getValue()")).toBeUndefined();
  expect(analyze("value")).toBeUndefined();
});
