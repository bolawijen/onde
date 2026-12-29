import { expect, test } from "bun:test";
import { compile } from "../harness";

test("argv element access lowers as a runtime string", () => {
  const ctx = compile("const value = Bun.argv[2];");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("string literal expressions lower to runtime string data", () => {
  const ctx = compile('const value = "onde";');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime string methods lower with literal arguments", () => {
  const ctx = compile('const value = Bun.argv[2]; const matches = value.startsWith("run");');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
