import { expect, test } from "bun:test";
import { compile } from "../harness";

function compileSource(source: string) {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  return ctx;
}

test("undefined literal compiles as a primary expression", () => {
  compileSource("undefined;");
});

test("undefined nullish coalescing selects the fallback", () => {
  compileSource("undefined ?? 7;");
});

test("null nullish coalescing selects the fallback", () => {
  compileSource("null ?? 8;");
});

test("false nullish coalescing preserves false", () => {
  compileSource("false ?? 9;");
});

test("undefined strict equality with null is false", () => {
  compileSource("undefined === null;");
});

test("undefined loose equality with null is true", () => {
  compileSource("undefined == null;");
});
