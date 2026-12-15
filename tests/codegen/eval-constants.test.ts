import { expect, test } from "bun:test";
import createContext from "../../src/codegen/context";
import { constantNumber } from "../../src/codegen/eval-constants";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

function evaluate(source: string): number | undefined {
  const ast = parse(source);
  const expression = ast.kinds.findIndex((kind) => kind === SyntaxKind.BinaryExpression);
  return expression < 0 ? undefined : constantNumber(ast, expression, createContext());
}

test("constant evaluator folds arithmetic expressions", () => {
  expect(evaluate("const value = 1 + 2 * 3;")).toBe(7);
  expect(evaluate("const value = (10 - 4) / 2;")).toBe(3);
  expect(evaluate("const value = 1_000 + 2;")).toBe(1002);
});

test("constant evaluator rejects unsupported expression kinds", () => {
  const ast = parse("const value = call();");
  const expression = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(expression).toBeGreaterThanOrEqual(0);
  expect(constantNumber(ast, expression, createContext())).toBeUndefined();
});
