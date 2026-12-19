import { expect, test } from "bun:test";
import { createContext, generate } from "../../src/node_modules/compiler";
import {
  isArgvRuntimeString,
  isConditionalRuntimeString,
  isRuntimeStringExpression,
  isStringValueNode,
} from "../../src/node_modules/compiler/eval-runtime-strings";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { parse } from "../harness";

function node(source: string, kind: SyntaxKind): { ast: ReturnType<typeof parse>; index: number } {
  const ast = parse(source);
  return { ast, index: ast.kinds.findIndex((nodeKind) => nodeKind === kind) };
}

test("runtime string analysis recognizes literals and templates", () => {
  const literal = node('const value = "hello";', SyntaxKind.StringLiteral);
  expect(isStringValueNode(literal.ast, literal.index)).toBe(true);
  const template = node("const value = `hello`;", SyntaxKind.NoSubstitutionTemplateLiteral);
  expect(isStringValueNode(template.ast, template.index)).toBe(true);
});

test("runtime string analysis recognizes conditional string values", () => {
  const conditional = node('const value = flag ? "yes" : "no";', SyntaxKind.ConditionalExpression);
  expect(isConditionalRuntimeString(conditional.ast, conditional.index)).toBe(true);
  expect(isRuntimeStringExpression(conditional.ast, conditional.index)).toBe(true);
  const mixed = node('const value = flag ? "yes" : 0;', SyntaxKind.ConditionalExpression);
  expect(isConditionalRuntimeString(mixed.ast, mixed.index)).toBe(false);
});

test("source string methods lower runtime argv receivers by AST shape and intern id", () => {
  const ctx = createContext();
  generate(parse(
    'const message = Bun.argv[2]; ' +
    'const starts = message.startsWith("run"); ' +
    'const includes = message.includes("run"); ' +
    'const directStarts = Bun.argv[2].startsWith("run"); ' +
    'const directIncludes = Bun.argv[2].includes("run");',
  ), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime string analysis recognizes argv values and comparisons", () => {
  const argv = node("const value = Bun.argv[2];", SyntaxKind.ElementAccessExpression);
  expect(isArgvRuntimeString(argv.ast, argv.index)).toBe(true);
  expect(isRuntimeStringExpression(argv.ast, argv.index)).toBe(true);
  const comparison = node('const value = Bun.argv[2] === "run";', SyntaxKind.BinaryExpression);
  expect(isArgvRuntimeString(comparison.ast, comparison.index)).toBe(true);
});

import { expr } from "../../src/node_modules/compiler/eval";
import { createContext } from "../../src/node_modules/compiler/context";

test("native expression lowering folds a static template expression", () => {
  const table = parse('const message = `hello ${"onde"}`;');
  const index = Array.from(table.kinds).findIndex((kind) => kind === SyntaxKind.TemplateExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  const ctx = createContext();
  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module path suffix concatenation lowers for a sliced runtime base", () => {
  const ctx = createContext();
  generate(parse(
    'function withExtension(base: string) { return base.slice(0, -3) + ".ts"; }',
  ), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
