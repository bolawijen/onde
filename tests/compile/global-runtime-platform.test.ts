import { expect, test } from "bun:test";
import { compile } from "../harness";
import { moduleDefinitions } from "../../node_modules/global";
import { MODULE_FUNCTION, MODULE_OBJECT } from "../../node_modules/codegen/context";
const modules = moduleDefinitions;

function members(name: string): string[] {
  const index = modules[0].indexOf(name);
  if (index < 0) return [];
  const start = modules[2][index];
  return modules[4].slice(start, start + modules[3][index]);
}

test("BigInt is registered as a global function", () => {
  const index = modules[0].indexOf("BigInt");
  expect(index).toBeGreaterThanOrEqual(0);
  expect(modules[1][index]).toBe(MODULE_FUNCTION);
  expect(members("BigInt")).toEqual(["call"]);
});

test("BigInt call lowers numeric input", () => {
  const ctx = compile("const value = BigInt(42);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});

test("os is registered from the global module", () => {
  const index = modules[0].indexOf("os");
  expect(index).toBeGreaterThanOrEqual(0);
  expect(modules[1][index]).toBe(MODULE_OBJECT);
  expect(members("os")).toEqual(["release"]);
});

test("os.release lowers an imported call", () => {
  const ctx = compile('import { release } from "os"; const value = release();');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});
