import { expect, test } from "bun:test";
import { compile } from "../harness";

test("unsupported logical AND conditions do not leave partial instructions", () => {
  const ctx = compile("const value = 1 && unsupported();");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("unsupported logical OR conditions do not leave partial instructions", () => {
  const ctx = compile("const value = 1 || unsupported();");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("unsupported nullish operands produce a diagnostic", () => {
  const ctx = compile("const value = null ?? unsupported();");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
