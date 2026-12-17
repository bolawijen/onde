import { expect, test } from "bun:test";
import { expr } from "../../src/codegen/eval";
import { createContext } from "../../src/codegen/context";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

function templateNode(source: string) {
  const table = parse(source);
  const index = table.kinds.findIndex((kind) => kind === SyntaxKind.TemplateExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  return { table, index };
}

test("runtime template interpolation lowers Bun argv string values", () => {
  const { table, index } = templateNode("const message = `hello ${Bun.argv[2]}!`;");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime templates preserve multiple interpolation segments", () => {
  const { table, index } = templateNode("const message = `[${Bun.argv[2]}:${Bun.argv[3]}]`;");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime templates reject unsupported numeric coercion before emitting code", () => {
  const { table, index } = templateNode("const message = `value=${42}`;");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
});
