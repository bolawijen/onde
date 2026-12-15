import { expect, test } from "bun:test";
import type * as ts from "typescript";
import { SyntaxKind } from "../../src/parser/syntax";
import { initializeArray } from "../../src/codegen/array";
import { createContext } from "../../src/codegen/context";

test("array initialization propagates unsupported element lowering", () => {
  const ctx = createContext();
  const unsupported = { kind: SyntaxKind.ParenthesizedExpression } as ts.Expression;

  expect(initializeArray("values", [unsupported], ctx, () => false)).toBe(false);
});
