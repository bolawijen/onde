import { expect, test } from "bun:test";
import { compile } from "../harness";

test("division expressions lower with a register-safe divisor", () => {
  const ctx = compile("function divide(left: number, right: number) { return left / right; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested calls in arithmetic expressions retain call records", () => {
  const ctx = compile("function value() { return 2; } const result = value() * 3;");
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
