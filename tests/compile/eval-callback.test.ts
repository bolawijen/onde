import { expect, test } from "bun:test";
import { compile } from "../harness";

test("expression statements reach the expression lowerer", () => {
  const ctx = compile("1;");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source condition lowering evaluates a registered variable", () => {
  const ctx = compile("const flag = 1; if (flag) {}");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source condition lowering reports unsupported property conditions", () => {
  const ctx = compile("if (state.ready) {}");

  expect(ctx.warnings.some((warning) => warning.includes("IfStatement condition"))).toBe(true);
});

test("source condition lowering handles nested parentheses and boolean boundaries", () => {
  for (const condition of ["(((true)))", "(((false)))", "(((0)))"]) {
    const ctx = compile(`if (${condition}) {}`);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});
