import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget } from "typescript";
import { containsDivMod } from "../../../src/codegen/calls";

test("call lowering scans structural AST children for nested div/mod operations", () => {
  const nested = createSourceFile(
    "nested.ts",
    "const value = left + (right / divisor);",
    ScriptTarget.Latest,
    true,
  );
  const initializer = (nested.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0].initializer!;
  expect(containsDivMod(initializer)).toBe(true);

  const plain = createSourceFile(
    "plain.ts",
    "const value = left + (right * factor);",
    ScriptTarget.Latest,
    true,
  );
  const plainInitializer = (plain.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0].initializer!;
  expect(containsDivMod(plainInitializer)).toBe(false);
});
