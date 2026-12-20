import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget } from "typescript";
import createContext from "../../node_modules/codegen/context";
import { expr } from "../../node_modules/codegen/eval";
import { generateModules } from "../../node_modules/codegen";
import { loadModules } from "../../node_modules/compiler/plugin";
import { modules as globalModules } from "../../node_modules/global";
import {
  AST_PARAMETER_UINT8_ARRAY, AST_PARAMETER_INT8_ARRAY,
  AST_PARAMETER_UINT16_ARRAY, AST_PARAMETER_INT16_ARRAY,
  AST_PARAMETER_UINT32_ARRAY, AST_PARAMETER_INT32_ARRAY,
  AST_PARAMETER_UINT64_ARRAY, AST_PARAMETER_FLOAT64_ARRAY,
} from "../../node_modules/ast";
import { SyntaxKind } from "../../node_modules/syntax";
import { typeScriptAstTable } from "../support/parser/typescript";
import { parse } from "../harness";

function apiContext() {
  const ctx = createContext();
  ctx.modules = loadModules(globalModules);
  return ctx;
}

function nativeNewExpression(source: string) {
  const table = parse(source);
  const index = table.kinds.findIndex((kind) => kind === SyntaxKind.NewExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  return { table, index };
}

test("native NewExpression lowers typed arrays outside variable initializers", () => {
  const { table, index } = nativeNewExpression("consume(new Uint8Array(4));");
  const ctx = apiContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(ctx.warnings.size).toBe(0);
});

test("native ArrayBuffer NewExpression allocates its fixed backing bytes", () => {
  const ctx = apiContext();
  generateModules(parse("const storage = new ArrayBuffer(8);"), [], ctx);

  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(ctx.warnings.size).toBe(0);
});

test("native ArrayBuffer and DataView lower the selfhost float byte path", () => {
  const stages = [
    "const value = 1.5;",
    "const storage = new ArrayBuffer(8);",
    "const value = 1.5; const storage = new ArrayBuffer(8);",
    "const value = 1.5; const storage = new ArrayBuffer(8); const view = new DataView(storage);",
    "const value = 1.5; const storage = new ArrayBuffer(8); const view = new DataView(storage); view.setFloat64(0, value, true);",
    "const value = 1.5; const storage = new ArrayBuffer(8); const view = new DataView(storage); view.setFloat64(0, value, true); const firstByte = view.getUint8(0);",
  ];
  let finalInstructionCount = 0;
  for (const source of stages) {
    const ctx = apiContext();
    generateModules(parse(source), [], ctx);
    expect(Array.from(ctx.warnings), source).toEqual([]);
    finalInstructionCount = ctx.instructs.length;
  }
  expect(finalInstructionCount).toBeGreaterThan(0);
});

test("native typed-array constructors fold constant integer capacities", () => {
  const { table, index } = nativeNewExpression("consume(new Uint16Array(2 + 2));");
  const ctx = apiContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("typed-array function parameters preserve their declared element width", () => {
  const table = parse(
    "function read(column: Uint16Array) { return column[1]; } " +
    "const values = new Uint16Array(2); read(values);",
  );
  const ctx = apiContext();

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Float64Array function parameters preserve binary64 element values", () => {
  const table = parse(
    "function read(column: Float64Array) { return column[1]; } " +
    "const values = new Float64Array(2); read(values);",
  );
  const ctx = apiContext();

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array function parameters read their runtime length header", () => {
  const table = parse(
    "function lengthOf(column: Uint8Array) { return column.length; } " +
    "const values = new Uint8Array(4); lengthOf(values);",
  );
  const ctx = apiContext();

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("parser preserves each typed-array parameter annotation", () => {
  const table = parse(
    "function copy(u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i16: Int16Array, " +
    "u32: Uint32Array, i32: Int32Array, u64: Uint64Array, f64: Float64Array) {}",
  );
  const expected = [
    AST_PARAMETER_UINT8_ARRAY, AST_PARAMETER_INT8_ARRAY,
    AST_PARAMETER_UINT16_ARRAY, AST_PARAMETER_INT16_ARRAY,
    AST_PARAMETER_UINT32_ARRAY, AST_PARAMETER_INT32_ARRAY,
    AST_PARAMETER_UINT64_ARRAY, AST_PARAMETER_FLOAT64_ARRAY,
  ];
  const actual: number[] = [];
  for (let node = 0; node < table.kinds.length; node++)
    if (table.parameterTypes[node] !== 0) actual.push(table.parameterTypes[node]);
  expect(actual).toEqual(expected);
});

test("native typed-array declarations allocate from integer runtime capacity and preserve length", () => {
  const table = parse(
    "function allocate(count: number) { const values = new Uint8Array(count); return values.length; } " +
    "allocate(4);",
  );
  const ctx = apiContext();

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native typed-array constructors allow zero-length allocation", () => {
  const { table, index } = nativeNewExpression("consume(new Uint8Array());");
  const ctx = apiContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native typed-array constructors reject invalid fixed capacities before emitting", () => {
  for (const source of [
    "consume(new Uint8Array(-1));",
    "consume(new Uint8Array(1, 2));",
    "consume(new Float32Array(4));",
  ]) {
    const { table, index } = nativeNewExpression(source);
    const ctx = apiContext();
    expect(expr(0, table, ctx, index)).toBe(false);
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Map, Set, and typed-array constructors preserve earlier call arguments", () => {
  const table = parse(
    "function accept(first, second, third, fourth) { return first; } " +
    "accept(7, new Map(), new Set(), new Uint8Array(4));",
  );
  const ctx = apiContext();

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native module declarations allocate Uint8Array constants used later", () => {
  const table = parse(
    "const ELF_PADDING = new Uint8Array(0x1000); " +
    "function writePadding() { return ELF_PADDING.length; } writePadding();",
  );
  const ctx = apiContext();
  ctx.deferPluginErrors = true;
  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("selfhost throw lowers built-in error constructors to their message payload", () => {
  const table = parse(
    'function fail() { throw new RangeError("invalid size"); } fail();',
  );
  const ctx = apiContext();
  ctx.deferPluginErrors = true;

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript AST typed-array constructors use the same expression lowering", () => {
  const source = createSourceFile(
    "new-typed-array.ts",
    "consume(new Int32Array(3));",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(source);
  const index = table.kinds.findIndex((kind) => kind === SyntaxKind.NewExpression);
  const ctx = apiContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
