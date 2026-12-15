import { expect, test } from "bun:test";
import createContext from "../../src/codegen/context";
import { lowerSafeIntegerCheck } from "../../src/codegen/eval-safe-integer";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

function call(source: string) {
  const ast = parse(source);
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  return { ast, index };
}

test("safe integer lowering folds constant arguments", () => {
  const { ast, index } = call("const value = Number.isSafeInteger(42);");
  const ctx = createContext();
  expect(lowerSafeIntegerCheck(0, ast, index, ctx, () => false, () => false)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("safe integer lowering rejects unrelated calls", () => {
  const { ast, index } = call("const value = check(42);");
  expect(lowerSafeIntegerCheck(0, ast, index, createContext(), () => false, () => false)).toBe(false);
});
