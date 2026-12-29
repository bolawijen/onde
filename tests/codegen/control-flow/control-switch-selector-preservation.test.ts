import { expect, test } from "bun:test";
import { compile } from "../../harness";

test("switch selectors survive arithmetic case labels", () => {
  const ctx = compile("let value = 2; switch (value) { case 1 + 1: value = 3; break; default: value = 4; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("switch selectors survive function-call case labels", () => {
  const ctx = compile("function key() { return 2; } let value = 2; switch (value) { case key(): value = 3; break; default: value = 4; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBeGreaterThan(0);
});
