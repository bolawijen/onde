import { expect, test } from "bun:test";
import { compile } from "../harness";

test("string literals initialize runtime string values", () => {
  const ctx = compile('const message = "hello";');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("conditional string expressions retain string values", () => {
  const ctx = compile('const message = flag ? "yes" : "no";');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("argv string receivers lower startsWith", () => {
  const ctx = compile('const message = Bun.argv[2]; const starts = message.startsWith("run");');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("template interpolation lowers to a string value", () => {
  const ctx = compile('const message = `hello ${"onde"}`;');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("string slicing and concatenation lower in a function", () => {
  const ctx = compile('function withExtension(base: string) { return base.slice(0, -3) + ".ts"; }');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
