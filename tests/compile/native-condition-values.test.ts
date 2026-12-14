import { expect, test } from "bun:test";
import { compile } from "../harness";

test("native if conditions accept truthy value expressions", () => {
  const ctx = compile("if (1 + 2) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if conditions accept negated value expressions", () => {
  const ctx = compile("if (!(1 + 2)) { let value = 3; }");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
