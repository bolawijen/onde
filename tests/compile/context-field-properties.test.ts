import { expect, test } from "bun:test";
import { compile } from "../harness";

test("CompileContext scalar fields can be read", () => {
  const ctx = compile("function read(ctx: CompileContext) { return ctx.deferPluginErrors; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompileContext scalar fields can be assigned", () => {
  const ctx = compile("function configure(ctx: CompileContext) { ctx.deferPluginErrors = true; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
