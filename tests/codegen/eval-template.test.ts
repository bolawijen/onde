import { expect, test } from "bun:test";
import { createContext, generate, generateModules } from "../../node_modules/codegen";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

function compileTemplate(source: string) {
  const table = parse(source);
  expect(table.kinds.some((kind) => kind === SyntaxKind.TemplateExpression)).toBe(true);
  const ctx = createContext();
  generate(table, ctx);
  return ctx;
}

test("runtime template interpolation lowers Bun argv string values", () => {
  const ctx = compileTemplate("const message = `hello ${Bun.argv[2]}!`;");
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(ctx.patchIndexes).toContain(ctx.processStackBaseOffset);
});

test("programs without Bun argv do not emit process-stack setup", () => {
  const ctx = createContext();
  generate(parse("const value = 42;"), ctx);
  expect(ctx.processStackBaseOffset).toBe(-1);
});

test("runtime templates preserve multiple interpolation segments", () => {
  const ctx = compileTemplate("const message = `[${Bun.argv[2]}:${Bun.argv[3]}]`;");
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime templates read the process argv from inside function frames", () => {
  const table = parse("function message() { return `arg=${Bun.argv[2]}`; }");
  const ctx = createContext();
  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("template literals fold constant numbers and primitive values", () => {
  const ctx = compileTemplate(
    "const message = `number=${42}; bool=${true}; null=${null}; undefined=${undefined}`;",
  );
  expect(ctx.warnings.size).toBe(0);
});

test("runtime templates stringify dynamic integer coercion", () => {
  const ctx = compileTemplate("let value = 42; const message = `value=${value}`;");
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
