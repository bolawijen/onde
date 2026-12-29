import { expect, test } from "bun:test";
import { compile } from "../harness";
import { moduleDefinitions } from "../../node_modules/global";
import { loadModules } from "../../node_modules/compiler/plugin";

const modules = loadModules(moduleDefinitions);

function members(name: string): string[] {
  const index = modules[0].indexOf(name);
  if (index < 0) return [];
  const start = modules[2][index];
  return modules[4].slice(start, start + modules[3][index]);
}

function compiles(source: string): void {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
}

test("Error globals are callable function modules", () => {
  for (const name of ["Error", "TypeError", "RangeError"]) {
    const index = modules[0].indexOf(name);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(modules[1][index]).toBe("function");
    expect(members(name)).toEqual(["call", "constructor"]);
  }
});

test("Error function call lowers its returned value", () => {
  compiles('const value = Error("error"); process.exit(value ? 0 : 1);');
});

test("Error constructor lowers its returned value", () => {
  compiles('const value = new Error("error"); process.exit(value ? 0 : 1);');
});

test("TypeError function call lowers its returned value", () => {
  compiles('const value = TypeError("type"); process.exit(value ? 0 : 1);');
});

test("TypeError constructor lowers its returned value", () => {
  compiles('const value = new TypeError("type"); process.exit(value ? 0 : 1);');
});

test("RangeError function call lowers its returned value", () => {
  compiles('const value = RangeError("range"); process.exit(value ? 0 : 1);');
});

test("RangeError constructor lowers its returned value", () => {
  compiles('const value = new RangeError("range"); process.exit(value ? 0 : 1);');
});

test("Error constructor accepts no message", () => {
  compiles("const value = new Error(); process.exit(value ? 0 : 1);");
});
