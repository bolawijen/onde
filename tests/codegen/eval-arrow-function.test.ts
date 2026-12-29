import { expect, test } from "bun:test";
import { compile } from "../harness";

test("block-bodied arrow functions are callable", () => {
  const ctx = compile("const add = (left, right) => { return left + right; }; const value = add(2, 3);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes.length).toBeGreaterThan(0);
});

test("concise arrow functions return their expression result", () => {
  const ctx = compile("const increment = (value: number) => value + 1; const result = increment(2);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested arrow assignments are rejected without closure support", () => {
  const ctx = compile("function outer() { const inner = () => 1; return inner(); }");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
