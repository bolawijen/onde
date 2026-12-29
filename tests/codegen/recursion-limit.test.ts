import { expect, test } from "bun:test";
import { compile } from "../harness";

function nestedExpression(depth: number): string {
  return "(".repeat(depth) + "1" + ")".repeat(depth);
}

test("selfhost compiler handles nested parenthesized expressions", () => {
  const ctx = compile("const value = " + nestedExpression(8) + ";");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("separate compile contexts retain independent source state", () => {
  const first = compile("const first = 1;");
  const second = compile("const second = 2;");
  expect(Array.from(first.warnings)).toEqual([]);
  expect(Array.from(second.warnings)).toEqual([]);
  expect(first.instructs.length).toBeGreaterThan(0);
  expect(second.instructs.length).toBeGreaterThan(0);
});
