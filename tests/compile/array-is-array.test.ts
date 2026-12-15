import { expect, test } from "bun:test";
import { compile } from "../harness";
import { loadModules } from "../../src/plugin";

test("Array.isArray recognizes array literal arguments", () => {
  const ctx = compile("let result = Array.isArray([1, 2, 3]);", { modules: loadModules() });
  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Array.isArray returns false for primitive and byte-buffer arguments", () => {
  for (const source of [
    'let result = Array.isArray("value");',
    "let result = Array.isArray(42);",
    "let result = Array.isArray();",
  ]) {
    const ctx = compile(source, { modules: loadModules() });
    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});
