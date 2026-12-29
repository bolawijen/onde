import { expect, test } from "bun:test";
import { compile } from "../harness";

test("typeof reads a typed numeric parameter", () => {
  const ctx = compile("function kind(value: number) { return typeof value; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typeof reads a typed string parameter", () => {
  const ctx = compile("function kind(value: string) { return typeof value; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typeof reads a typed boolean parameter", () => {
  const ctx = compile("function kind(value: boolean) { return typeof value; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typeof does not infer an untyped parameter from a global binding", () => {
  const ctx = compile("const value = 1; function kind(value) { return typeof value; }");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
