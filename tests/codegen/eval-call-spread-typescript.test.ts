import { expect, test } from "bun:test";
import { compile } from "../harness";

test("source calls expand nested static array spreads", () => {
  const ctx = compile(
    "function sum(a, b, c) { return a + b + c; } const result = sum(...[1, ...[2, 3]]);",
  );
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source calls reject runtime array spreads", () => {
  const ctx = compile(
    "function sum(a, b) { return a + b; } let values = [1, 2]; const result = sum(...values);",
  );
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("source calls reject sparse literal spreads", () => {
  const ctx = compile("function take(a, b, c) { return a; } const value = take(...[1, , 3]);");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("expanded arguments retain ABI order", () => {
  const ctx = compile(
    "function sum(a, b, c, d) { return a + d; } const result = sum(1, ...[2, 3], 4);",
  );
  expect(ctx.funcParamCounts).toContain(4);
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
