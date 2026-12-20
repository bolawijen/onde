import { expect, test } from "bun:test";
import { compile } from "../harness";
import { modules as apiModules } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";
import { readIntern } from "../../node_modules/codegen/name";

test("Number is registered as a global conversion function", () => {
  const module = apiModules.find(entry => entry[0] === "Number");
  expect(module).toBeDefined();
  expect(module?.[1]).toBe("function");
  expect(module?.[2]).toEqual(["call"]);

  for (const source of [
    "const value = Number(42);",
    "const value = Number(BigInt(42));",
    "const value = Number();",
  ]) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.pluginErrors).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});



const pluginModules = loadModules(apiModules);

function members(name: string): string[] {
  const moduleIndex = pluginModules[0].indexOf(name);
  if (moduleIndex < 0) return [];
  const start = pluginModules[2][moduleIndex];
  const count = pluginModules[3][moduleIndex];
  return pluginModules[4].slice(start, start + count);
}

test("kernel Error globals are registered as callable function modules", () => {
  for (const name of ["Error", "TypeError", "RangeError"]) {
    const moduleIndex = pluginModules[0].indexOf(name);
    expect(moduleIndex).toBeGreaterThanOrEqual(0);
    expect(pluginModules[1][moduleIndex]).toBe("function");
    expect(members(name)).toEqual(["call", "constructor"]);
  }
});

test("BigInt is registered through the global API rather than compiler injection", () => {
  const moduleIndex = pluginModules[0].indexOf("BigInt");
  expect(moduleIndex).toBeGreaterThanOrEqual(0);
  expect(pluginModules[1][moduleIndex]).toBe("function");
  expect(members("BigInt")).toEqual(["call"]);

  const ctx = compile("const value = BigInt(42);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("os is registered from the global module", () => {
  const moduleIndex = pluginModules[0].indexOf("os");
  expect(moduleIndex).toBeGreaterThanOrEqual(0);
  expect(pluginModules[1][moduleIndex]).toBe("object");
  expect(members("os")).toEqual(["release"]);

  const ctx = compile('import { release } from "os"; const value = release();');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Error family function calls and constructors lower with shared message handling", () => {
  const sources = [
    'const value = Error("error"); console.log(value);',
    'const value = new Error("error"); console.log(value);',
    'const value = TypeError("type"); console.log(value);',
    'const value = new TypeError("type"); console.log(value);',
    'const value = RangeError("range"); console.log(value);',
    'const value = new RangeError("range"); console.log(value);',
    'const value = new Error(); console.log(value);',
    'const message = Bun.argv[2]; const value = new RangeError(message); console.log(value);',
  ];

  for (const source of sources) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.pluginErrors).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("NaN and Infinity identifiers emit their IEEE-754 payloads", () => {
  const ctx = compile("function getNaN() { return NaN; } function getInfinity() { return Infinity; } getNaN(); getInfinity();");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.primitiveRegistryLoaded).toBe(true);
  expect(ctx.primitiveNameIds).toContain(readIntern("NaN", ctx));
  expect(ctx.primitiveNameIds).toContain(readIntern("Infinity", ctx));

  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const hasImmediate = (high: number): boolean => {
    for (let index = 0; index <= code.length - 10; index++) {
      if (code[index] === 0x48 && code[index + 1] === 0xb8 &&
          code[index + 2] === 0 && code[index + 3] === 0 &&
          code[index + 4] === 0 && code[index + 5] === 0 &&
          code[index + 6] === (high & 0xff) &&
          code[index + 7] === ((high >>> 8) & 0xff) &&
          code[index + 8] === ((high >>> 16) & 0xff) &&
          code[index + 9] === ((high >>> 24) & 0xff))
        return true;
    }
    return false;
  };
  expect(hasImmediate(0x7ff80000)).toBe(true);
  expect(hasImmediate(0x7ff00000)).toBe(true);
});
