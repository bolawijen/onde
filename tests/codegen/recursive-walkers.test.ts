import { expect, test } from "bun:test";
import { compile } from "../harness";

test("selfhost compiler handles deeply nested parenthesized expressions", () => {
  const depth = 48;
  const source = "const value = " + "(".repeat(depth) + "1" + ")".repeat(depth) + ";";
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("selfhost compiler keeps nested function scopes independent", () => {
  const ctx = compile(
    "function outer(value: number) { function inner(value: number) { return value + 1; } return inner(value); }",
  );
  expect(ctx.funcIdentifierIndexes.length).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
