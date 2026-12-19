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
