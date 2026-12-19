import { expect, test } from "bun:test";
import { createContext, generate, generateModules } from "../../node_modules/codegen";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

function compile(source: string) {
  const table = parse(source);
  expect(table.kinds.some((kind) => kind === SyntaxKind.ArrowFunction)).toBe(true);
  const ctx = createContext();
  generate(table, ctx);
  return ctx;
}

test("module variable block-bodied arrows are registered and callable", () => {
  const ctx = compile(
    "const add = (left, right) => { return left + right; }; " +
    "const result = add(20, 22);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([2]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("packed function calls resolve local declarations through interned symbol ids", () => {
  const table = parse(
    "function increment(value) { return value + 1; } " +
    "const result = increment(41);",
  );
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module variable concise arrows return their expression result", () => {
  const ctx = compile(
    "const double = (value) => value * 2; " +
    "const result = double(21);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module-scope arrow assignment is registered and callable", () => {
  const ctx = compile(
    "let increment; " +
    "increment = (value: number) => value + 1; " +
    "const result = increment(41);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module-scope assigned arrows support block bodies", () => {
  const ctx = compile(
    "let add; " +
    "add = (left, right) => { return left + right; }; " +
    "const result = add(20, 22);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([2]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
});

test("module-scope assigned arrows preserve explicit parameter and return types", () => {
  const ctx = compile(
    "let increment; " +
    "increment = (value: number): number => value + 1; " +
    "const result = increment(41);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
});

test("multiple module-scope arrow assignments register independent functions", () => {
  const ctx = compile(
    "let increment; let double; " +
    "increment = value => value + 1; " +
    "double = value => value * 2; " +
    "const result = increment(double(20));",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(2);
  expect(ctx.funcParamCounts).toEqual([1, 1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(2);
});

test("parenthesized module-scope arrow assignments resolve to their registered function", () => {
  const ctx = compile(
    "let increment; " +
    "increment = ((value: number) => value + 1); " +
    "const result = increment(41);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
});

test("assigned arrow functions are not materialized as first-class runtime values", () => {
  const ctx = compile(
    "let increment; " +
    "increment = value => value + 1; " +
    "const callback = increment;",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.callFuncs.length).toBe(0);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});

test("nested arrow assignment is rejected without lexical closure support", () => {
  const ctx = compile(
    "function setup() { " +
    "let increment; " +
    "increment = value => value + 1; " +
    "return increment(41); " +
    "} " +
    "const result = setup();",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});

test("inline arrow callback is not mistaken for a statically named function", () => {
  const ctx = compile(
    "function apply(callback) { return callback(1); } " +
    "const result = apply(value => value + 1);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});

test("single-parameter concise arrows are callable", () => {
  const ctx = compile(
    "const increment = value => value + 1; " +
    "const result = increment(41);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
});

test("arrow parameter and return type annotations are erased before lowering", () => {
  const ctx = compile(
    "const add = (left: number, right: number): number => left + right; " +
    "const result = add(20, 22);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([2]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("multiple arrow declarations in one variable statement register separately", () => {
  const ctx = compile(
    "const increment = value => value + 1, " +
    "double = value => value * 2; " +
    "const result = increment(double(20));",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(2);
  expect(ctx.funcParamCounts).toEqual([1, 1]);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(2);
});


test("module graph lowering emits callable arrow function bodies", () => {
  const table = parse(
    "const square = (value) => value * value; " +
    "const result = square(9);",
  );
  const ctx = createContext();

  generateModules(table, [], ctx);
  expect({
    functionCount: ctx.funcIdentifierIndexes.length,
    callCount: ctx.callFuncs.length,
    warnings: Array.from(ctx.warnings),
  }).toEqual({
    functionCount: 1,
    callCount: 1,
    warnings: [],
  });
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("arrow concise aggregate returns are rejected instead of returning placeholders", () => {
  const ctx = compile(
    "const make = () => ({ value: 42 }); " +
    "const result = make();",
  );

  expect(ctx.warnings.size).toBeGreaterThan(0);
});

test("duplicate arrow bindings are diagnosed after byte-span interning", () => {
  const ctx = compile(
    "const mapper = value => value; " +
    "const mapper = other => other;",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes('duplicates function binding "mapper"'),
  )).toBe(true);
});

test("nested arrow closures are rejected until lexical captures are supported", () => {
  const ctx = compile(
    "const makeAdder = (base) => { " +
    "const add = (value) => value + base; " +
    "return add(1); " +
    "}; " +
    "const result = makeAdder(41);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});
