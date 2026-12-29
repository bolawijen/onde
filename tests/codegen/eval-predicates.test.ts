import { expect, test } from "bun:test";
import { compile } from "../harness";

test("boolean conditions lower comparisons", () => {
  const ctx = compile("const value = 1 < 2; if (value) { const result = 3; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("null comparison lowers to a boolean result", () => {
  const ctx = compile("const value = null; const isNull = value === null;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("string literals lower as truthy condition operands", () => {
  const ctx = compile('if ("ready") { const value = 1; }');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("static object keys lower in in-operator conditions", () => {
  const ctx = compile('const value = "ready" in { ready: true };');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("dynamic object keys are rejected in in-operator conditions", () => {
  const ctx = compile("const value = key in { ready: true };");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
