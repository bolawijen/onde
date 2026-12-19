import { expect, test } from "bun:test";
import { compile } from "../harness";

test("global Array.isArray accepts userland Array values", () => {
  const ctx = compile(`
    let values = [7];
    let literalArray = Array.isArray([1, 2]);
    let variableArray = Array.isArray(values);
    let numberValue = Array.isArray(1);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global Array keeps push and pop out of its public static API", () => {
  const ctx = compile(`
    let values = [7];
    Array.push(values, 12);
    Array.pop(values);
  `);
  const warnings = Array.from(ctx.warnings);
  expect(warnings.some((warning) => warning.includes("Array.push"))).toBe(true);
  expect(warnings.some((warning) => warning.includes("Array.pop"))).toBe(true);
});
