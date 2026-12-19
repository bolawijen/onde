import { expect, test } from "bun:test";
import createContext from "../../src/node_modules/compiler/context";
import { writeIntern } from "../../src/name";
import { safeIntegerCheck } from "../../src/node_modules/compiler/eval-safe-integer";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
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
  expect(safeIntegerCheck(0, ast, index, ctx, () => false, () => false)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("safe integer lowering folds non-number literals to false", () => {
  for (const source of [
    "Number.isSafeInteger(true);",
    'Number.isSafeInteger("42");',
    "Number.isSafeInteger(null);",
  ]) {
    const { ast, index } = call(source);
    const ctx = createContext();
    expect(safeIntegerCheck(0, ast, index, ctx, () => false, () => false)).toBe(true);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("safe integer lowering rejects non-number identifier bindings", () => {
  const { ast, index } = call("Number.isSafeInteger(value);");
  const ctx = createContext();
  ctx.booleanVars[writeIntern("value", ctx)] = 1;

  expect(safeIntegerCheck(0, ast, index, ctx, () => false, () => false)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
});

test("safe integer lowering rejects unrelated calls", () => {
  const { ast, index } = call("const value = check(42);");
  expect(safeIntegerCheck(0, ast, index, createContext(), () => false, () => false)).toBe(false);
});
