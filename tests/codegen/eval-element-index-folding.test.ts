import { expect, test } from "bun:test";
import { compile } from "../harness";

test("element indexes fold 64-bit bitwise constant expressions", () => {
  const ctx = compile("const values = [10, 20, 30, 40]; const result = values[4294967297 & 3];");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("element indexes lower variable expressions", () => {
  const ctx = compile("const values = [10, 20, 30]; let index = 1; const result = values[index];");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
