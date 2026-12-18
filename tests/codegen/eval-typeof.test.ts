import { expect, test } from "bun:test";
import { createContext, generate } from "../../src/codegen";
import { parse } from "../harness";

function internedText(ctx: ReturnType<typeof createContext>): string {
  return new TextDecoder().decode(
    ctx.internPool.buffer.subarray(0, ctx.internPool.length),
  );
}

test("typeof built-in identifiers classifies packed AST names without string decoding", () => {
  const ctx = createContext();
  generate(parse("const kind = typeof Bun;"), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(internedText(ctx)).toContain("object");
});

test("typeof boolean module bindings preserves the boolean primitive type", () => {
  const ctx = createContext();
  generate(parse("const flag = true; const kind = typeof flag;"), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(internedText(ctx)).toContain("boolean");
  expect(internedText(ctx)).not.toContain("number");
});

test("typeof uses a boolean parameter annotation inside a function", () => {
  const ctx = createContext();
  generate(parse(
    "function inspect(flag: boolean) { return typeof flag; } " +
    "const kind = inspect(true);",
  ), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(internedText(ctx)).toContain("boolean");
});

test("typeof does not infer an untyped shadowing parameter from a global variable", () => {
  const ctx = createContext();
  generate(parse(
    "const value = \"module string\"; " +
    "function inspect(value) { return typeof value; } " +
    "const kind = inspect(42);",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("string");
});

test("typeof module lookup ignores locals declared inside other functions", () => {
  const ctx = createContext();
  generate(parse(
    "function hidden() { const value = \"inner string\"; return value; } " +
    "const kind = typeof value;",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("string");
});

test("typeof does not classify a shadowing parameter as a global function", () => {
  const ctx = createContext();
  generate(parse(
    "function helper() { return 1; } " +
    "function inspect(helper) { return typeof helper; } " +
    "const kind = inspect(42);",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("function");
});

test("typeof rejects a boolean union parameter instead of erasing undefined", () => {
  const ctx = createContext();
  generate(parse(
    "function inspect(flag: boolean | undefined) { return typeof flag; } " +
    "const kind = inspect(true);",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("boolean");
});
