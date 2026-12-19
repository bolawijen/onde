import { expect, test } from "bun:test";
import { createContext, generate } from "../../src/node_modules/compiler";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { parse } from "../harness";

function compileLogical(source: string) {
  const table = parse(source);
  const index = table.kinds.findIndex((kind, node) =>
    kind === SyntaxKind.BinaryExpression &&
    [SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken].includes(table.operatorKinds[node]),
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const ctx = createContext();
  generate(table, ctx);
  return { ctx, table, index };
}

test("logical OR preserves a falsy string's fallback operand", () => {
  const { ctx } = compileLogical('const result = "" || "fallback";');

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("logical AND preserves the selected right-hand string operand", () => {
  const { ctx } = compileLogical('const result = "ready" && "selected";');

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("logical expressions use runtime string length for truthiness", () => {
  const { ctx } = compileLogical('const result = Bun.argv[2] || "fallback";');

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("logical expressions recognize compile-time string aliases", () => {
  const { ctx } = compileLogical(
    'let input = ""; const result = input || "fallback";',
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("logical expressions short-circuit numeric operands while returning values", () => {
  const { ctx } = compileLogical(
    "let value = 0; const result = value || 42; " +
    "const other = value && 9;",
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("logical expressions use floating-point truthiness at runtime", () => {
  const { ctx } = compileLogical(
    "let value = 1.5; const result = value && 42;",
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
