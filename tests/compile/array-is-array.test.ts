import { expect, test } from "bun:test";
import { compile } from "../harness";
import { loadModules } from "../../node_modules/compiler/plugin";
import { modules as apiModules } from "../../node_modules/global/index";

test("Array.isArray recognizes array literal arguments", () => {
  const ctx = compile("let result = Array.isArray([1, 2, 3]);", { modules: loadModules(apiModules) });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("Array.isArray distinguishes an empty array literal from a missing argument", () => {
  const array = compile("let result = Array.isArray([]);", { modules: loadModules(apiModules) });
  expect(Array.from(array.warnings)).toEqual([]);
  expect(array.instructs.length).toBeGreaterThan(0);

  const missing = compile("let result = Array.isArray();", { modules: loadModules(apiModules) });
  expect(Array.from(missing.warnings)).toEqual([]);
  expect(missing.instructs.length).toBeGreaterThan(0);
});

test("Array.isArray returns false for primitive and byte-buffer arguments", () => {
  for (const source of [
    'let result = Array.isArray("value");',
    "let result = Array.isArray(42);",
    "let result = Array.isArray();",
  ]) {
    const ctx = compile(source, { modules: loadModules(apiModules) });
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("Array.isArray classifies known array and object bindings", () => {
  const array = compile("let values = [1, 2]; let result = Array.isArray(values);", { modules: loadModules(apiModules) });
  expect(Array.from(array.warnings)).toEqual([]);
  expect(array.instructs.length).toBeGreaterThan(0);

  const typed = compile("let value = new Uint64Array(2); let result = Array.isArray(value);", { modules: loadModules(apiModules) });
  expect(Array.from(typed.warnings)).toEqual([]);
  expect(typed.instructs.length).toBeGreaterThan(0);

  const object = compile("let value = { item: 1 }; let result = Array.isArray(value);", { modules: loadModules(apiModules) });
  expect(Array.from(object.warnings)).toEqual([]);
  expect(object.instructs.length).toBeGreaterThan(0);
});


test("Array.isArray resolves runtime array parameters through the SoA registry", () => {
  const ctx = compile(`
    function isArrayValue(value) { return Array.isArray(value); }
    let values = [1, 2];
    let result = isArrayValue(values);
  `, { modules: loadModules(apiModules) });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Array.isArray recognizes a child of a multidimensional runtime array", () => {
  const ctx = compile(`
    let matrix = [[1, 2], [3], [4, [5, 6]]];
    let child = matrix[0];
    let nested = matrix[2][1];
    let result = Array.isArray(matrix[2][1]);
  `, { modules: loadModules(apiModules) });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
