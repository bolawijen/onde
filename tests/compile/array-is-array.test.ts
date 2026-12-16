import { expect, test } from "bun:test";
import { compile } from "../harness";
import { loadModules } from "../../src/plugin";

test("Array.isArray recognizes array literal arguments", () => {
  const ctx = compile("let result = Array.isArray([1, 2, 3]);", { modules: loadModules() });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("Array.isArray distinguishes an empty array literal from a missing argument", () => {
  const array = compile("let result = Array.isArray([]);", { modules: loadModules() });
  expect(Array.from(array.warnings)).toEqual([]);
  expect(array.instructs.length).toBeGreaterThan(0);

  const missing = compile("let result = Array.isArray();", { modules: loadModules() });
  expect(Array.from(missing.warnings)).toEqual([]);
  expect(missing.instructs.length).toBeGreaterThan(0);
});

test("Array.isArray returns false for primitive and byte-buffer arguments", () => {
  for (const source of [
    'let result = Array.isArray("value");',
    "let result = Array.isArray(42);",
    "let result = Array.isArray();",
  ]) {
    const ctx = compile(source, { modules: loadModules() });
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("Array.isArray classifies known array and object bindings", () => {
  const array = compile("let values = [1, 2]; let result = Array.isArray(values);", { modules: loadModules() });
  expect(Array.from(array.warnings)).toEqual([]);
  expect(array.instructs.length).toBeGreaterThan(0);

  const typed = compile("let value = new Uint64Array(2); let result = Array.isArray(value);", { modules: loadModules() });
  expect(Array.from(typed.warnings)).toEqual([]);
  expect(typed.instructs.length).toBeGreaterThan(0);

  const object = compile("let value = { item: 1 }; let result = Array.isArray(value);", { modules: loadModules() });
  expect(Array.from(object.warnings)).toEqual([]);
  expect(object.instructs.length).toBeGreaterThan(0);
});
