import { expect, test } from "bun:test";
import { compile } from "../harness";

test("user function calls expand nested array literal spreads", () => {
  const ctx = compile(
    "function sum(a, b, c, d) { return a + b + c + d; } " +
    "const result = sum(1, ...[2, ...[3]], 4);",
  );
  expect(ctx.funcParamCounts).toContain(4);
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source function calls reject runtime array spreads", () => {
  const ctx = compile(
    "function sum(a, b) { return a + b; } let values = [1, 2]; const result = sum(...values);",
  );
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("spread arguments reserve stack slots beyond ABI registers", () => {
  const ctx = compile(
    "function sum(a, b, c, d, e, f, g) { return a + g; } " +
    "const result = sum(1, ...[2, 3, 4, 5, 6, 7]);",
  );
  expect(ctx.funcParamCounts).toContain(7);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("nested calls inside spread arguments preserve call records", () => {
  const ctx = compile(
    "function inner() { return 3; } function sum(a, b, c) { return a + b + c; } " +
    "const result = sum(1, ...[2, inner()]);",
  );
  expect(ctx.callFuncs.length).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("registered Math module calls accept literal spread arguments", () => {
  const ctx = compile("const value = Math.max(...[1, 2, 3]);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
