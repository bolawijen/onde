import { expect, test } from "bun:test";
import { compile } from "../harness";
import { createModules, moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";
import { readGlobalNameOffset, readIntern } from "../../node_modules/codegen/name";

import { typedArrayApi } from "../../node_modules/typed-array/methods";

const apiModules = loadModules(moduleDefinitions);

test("global registry factory creates independent SoA columns", () => {
  const first = loadModules(createModules());
  const second = loadModules(createModules());

  expect(first).toEqual(apiModules);
  expect(second).toEqual(apiModules);
  expect(first).not.toBe(apiModules);
  expect(first[0]).not.toBe(apiModules[0]);
  expect(second[4]).not.toBe(first[4]);

  first[0].push("__isolated__");
  expect(apiModules[0]).not.toContain("__isolated__");
  expect(second[0]).not.toContain("__isolated__");
});


test("global registry keeps all SoA columns aligned and callable", () => {
  expect(loadModules(createModules())).toEqual(apiModules);
  const moduleCount = apiModules[0].length;
  expect(apiModules[1]).toHaveLength(moduleCount);
  expect(apiModules[2]).toHaveLength(moduleCount);
  expect(apiModules[3]).toHaveLength(moduleCount);
  expect(apiModules[4].length).toBe(apiModules[5].length);

  const memberCount = apiModules[4].length;
  for (let moduleIndex = 0; moduleIndex < moduleCount; moduleIndex++) {
    const start = apiModules[2][moduleIndex];
    const count = apiModules[3][moduleIndex];
    expect(apiModules[0][moduleIndex].length).toBeGreaterThan(0);
    expect(apiModules[1][moduleIndex]).toMatch(/^(object|function)$/);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start + count).toBeLessThanOrEqual(memberCount);
  }
  for (let memberIndex = 0; memberIndex < memberCount; memberIndex++) {
    expect(apiModules[4][memberIndex].length).toBeGreaterThan(0);
    expect(typeof apiModules[5][memberIndex]).toBe("function");
  }
});

test("typed-array registry keeps a stable member order across constructors", () => {
  const expected = [
    "constructor", "from", "of", "set", "fill", "subarray", "copyWithin",
    "reverse", "slice", "toReversed", "toSorted", "with", "at", "includes",
    "indexOf", "lastIndexOf", "sort", "buffer", "length", "byteLength",
    "byteOffset", "BYTES_PER_ELEMENT", "every", "filter", "find", "findIndex",
    "findLast", "findLastIndex", "forEach", "join", "keys", "map", "reduce",
    "reduceRight", "some", "toLocaleString", "toString", "values", "entries",
  ];
  expect(expected).toEqual(Object.keys(typedArrayApi(0, 1)));
  for (const name of [
    "Int8Array", "Uint8Array", "Int16Array", "Uint16Array",
    "Int32Array", "Uint32Array", "Uint64Array",
  ]) {
    const moduleIndex = apiModules[0].indexOf(name);
    expect(moduleIndex).not.toBe(-1);
    const start = apiModules[2][moduleIndex];
    const count = apiModules[3][moduleIndex];
    expect(apiModules[4].slice(start, start + count)).toEqual(expected);
    expect(apiModules[5].slice(start, start + count)).toHaveLength(expected.length);
  }
});

test("Number is registered with safe-integer and numeric predicates", () => {
  const moduleIndex = apiModules[0].indexOf("Number");
  expect(moduleIndex).not.toBe(-1);
  expect(apiModules[1][moduleIndex]).toBe("function");
  const memberStart = apiModules[2][moduleIndex];
  const memberCount = apiModules[3][moduleIndex];
  expect(apiModules[4].slice(memberStart, memberStart + memberCount))
    .toEqual(["call", "isSafeInteger", "isInteger", "isFinite"]);
  expect(apiModules[5].slice(memberStart, memberStart + memberCount)).toHaveLength(4);
});

test("Number converts a numeric literal", () => {
  const ctx = compile("const value = Number(42);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});

test("Number converts a BigInt result", () => {
  const ctx = compile("const value = Number(BigInt(42));");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});

test("Number with no arguments returns zero", () => {
  const ctx = compile("const value = Number();");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});


const pluginModules = apiModules;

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

test("DataView.getUint32 lowers bounds-checked reads in both byte orders", () => {
  for (const source of [
    "const bytes = new ArrayBuffer(8); const view = new DataView(bytes); const value = view.getUint32(0, true);",
    "const bytes = new ArrayBuffer(8); const view = new DataView(bytes); const value = view.getUint32(0);",
  ]) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.pluginErrors).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("String.slice lowers runtime strings with full and bounded copies", () => {
  const ctx = compile(`
    function range(value: string, start: number, end: number) {
      return value.slice(start, end);
    }
    function whole(value: string) {
      return value.slice();
    }
    const selected = range("prefix-abcdef", 7, 9);
    const copied = whole("hello");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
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

function identifierOffset(ctx: ReturnType<typeof compile>, name: string): number {
  const id = readIntern(name, ctx);
  const offset = readGlobalNameOffset(id, ctx);
  if (id < 0 || offset === undefined) throw new Error(`identifier "${name}" has no data offset`);
  return offset;
}

test("NaN and Infinity values live in their identifier data slots", () => {
  const ctx = compile("function getNaN() { return NaN; } function getInfinity() { return Infinity; } getNaN(); getInfinity();");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);

  const nanOffset = identifierOffset(ctx, "NaN");
  const infinityOffset = identifierOffset(ctx, "Infinity");
  expect(nanOffset).not.toBe(infinityOffset);
  expect(Array.from(ctx.internPool.buffer.subarray(nanOffset, nanOffset + 8)))
    .toEqual([0, 0, 0, 0, 0, 0, 0xf8, 0x7f]);
  expect(Array.from(ctx.internPool.buffer.subarray(infinityOffset, infinityOffset + 8)))
    .toEqual([0, 0, 0, 0, 0, 0, 0xf0, 0x7f]);
  expect(ctx.patchIndexes).toContain(nanOffset);
  expect(ctx.patchIndexes).toContain(infinityOffset);
});
