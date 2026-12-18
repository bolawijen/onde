import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget, SyntaxKind as TsSyntaxKind } from "typescript";
import { expr } from "../../src/codegen/eval";
import { compile } from "../harness";

test("element index bitwise constants preserve native 64-bit semantics", () => {
  const ctx = compile(
    "let values = [10, 20, 30, 40]; " +
    "const andValue = values[4294967297 & 3]; " +
    "const orValue = values[4294967296 | 1]; " +
    "const xorValue = values[4294967296 ^ 4294967299]; " +
    "const notValue = values[~4294967294];",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript expression adapter folds bitwise element indexes with 32-bit coercion", () => {
  const ctx = compile("let values = [10, 20, 30, 40];");
  const source = createSourceFile(
    "element-index.ts",
    "const first = values[4294967296 | 1]; const second = values[~4294967294];",
    ScriptTarget.Latest,
    true,
  );
  const declaration = (source.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0];
  const expression = declaration.initializer;

  expect(expression.kind).toBe(TsSyntaxKind.ElementAccessExpression);
  expect(expr(0, expression, ctx)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

