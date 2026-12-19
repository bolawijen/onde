import { expect, test } from "bun:test";
import { appendNode, attachChild, nodeLength } from "../../node_modules/ast";
import createContext from "../../node_modules/codegen/context";
import { expr } from "../../node_modules/codegen/eval";
import { SyntaxKind } from "../../node_modules/syntax";
import { makeAstTableMutableForTest, parse } from "../harness";

test("expression lowering enforces a recursion limit and restores its depth after failure", () => {
  const table = makeAstTableMutableForTest(parse("const value = 1;"));
  const literal = table.kinds.findIndex((kind) => kind === SyntaxKind.NumericLiteral);
  expect(literal).toBeGreaterThanOrEqual(0);

  const start = table.starts[literal];
  const length = nodeLength(table, literal);
  let expression = literal;
  for (let depth = 0; depth < 640; depth++) {
    const parent = appendNode(table, SyntaxKind.ParenthesizedExpression, -1, start, length);
    attachChild(table, parent, expression);
    expression = parent;
  }

  const ctx = createContext();
  expect(expr(0, table, ctx, expression)).toBe(false);
  expect(ctx.expressionRecursionDepth).toBe(0);
  expect(Array.from(ctx.warnings).some((warning) => warning.includes("expression recursion limit"))).toBe(true);

  // A failed deeply nested expression must not poison the next evaluation.
  expect(expr(0, table, ctx, literal)).toBe(true);
  expect(ctx.expressionRecursionDepth).toBe(0);
});


test("expression recursion budgets are isolated by compiler context", () => {
  const table = makeAstTableMutableForTest(parse("const value = 1;"));
  const literal = table.kinds.findIndex((kind) => kind === SyntaxKind.NumericLiteral);
  const activeContext = createContext();
  const independentContext = createContext();

  activeContext.expressionRecursionDepth = 512;
  expect(expr(0, table, activeContext, literal)).toBe(false);
  expect(expr(0, table, independentContext, literal)).toBe(true);
  expect(activeContext.expressionRecursionDepth).toBe(512);
  expect(independentContext.expressionRecursionDepth).toBe(0);
});
