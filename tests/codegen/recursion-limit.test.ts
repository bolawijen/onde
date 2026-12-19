import { expect, test } from "bun:test";
import { appendNode, attachChild, nodeLength } from "../../node_modules/ast";
import createContext from "../../node_modules/codegen/context";
import { expr } from "../../node_modules/codegen/eval";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

test("expression lowering enforces a recursion limit and restores its depth after failure", () => {
  const table = parse("const value = 1;");
  const literal = table.kinds.findIndex((kind) => kind === SyntaxKind.NumericLiteral);
  expect(literal).toBeGreaterThanOrEqual(0);

  const start = table.starts[literal];
  const length = nodeLength(table, literal);
  let expression = literal;
  for (let depth = 0; depth < 160; depth++) {
    const parent = appendNode(table, SyntaxKind.ParenthesizedExpression, -1, start, length);
    attachChild(table, parent, expression);
    expression = parent;
  }

  const ctx = createContext();
  expect(expr(0, table, ctx, expression)).toBe(false);
  expect(ctx.expressionDepth).toBe(0);
  expect(Array.from(ctx.warnings).some((warning) => warning.includes("expression recursion limit"))).toBe(true);

  // A failed deeply nested expression must not poison the next evaluation.
  expect(expr(0, table, ctx, literal)).toBe(true);
  expect(ctx.expressionDepth).toBe(0);
});
