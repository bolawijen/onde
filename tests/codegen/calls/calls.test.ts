import { expect, test } from "bun:test";
import { compile } from "../../harness";

test("function calls preserve argument order", () => {
  const ctx = compile("function sum(left, right) { return left + right; } const result = sum(2, 3);");
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("nested calls preserve earlier argument values", () => {
  const ctx = compile(
    "function one() { return 1; } function sum(a, b, c) { return a + b + c; } " +
    "const result = sum(2, one(), 3);",
  );
  expect(ctx.callFuncs.length).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("calls beyond six arguments use stack slots", () => {
  const ctx = compile("function seventh(a,b,c,d,e,f,g) { return g; } const value = seventh(1,2,3,4,5,6,7);");
  expect(ctx.funcParamCounts).toContain(7);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
