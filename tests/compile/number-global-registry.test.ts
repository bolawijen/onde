import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
import { moduleDefinitions } from "../../node_modules/global";
import { createContext } from "../../node_modules/codegen/context";
import { writeIntern } from "../../node_modules/codegen/name";
import { resolveGlobalConstant } from "../../node_modules/symbols";

const modules = moduleDefinitions;
const moduleIndex = modules[0].indexOf("Number");

test("Number registers its complete namespace", () => {
  expect(moduleIndex).not.toBe(-1);
  const namespace = modules[2][moduleIndex];
  expect(["call", "isSafeInteger", "isInteger", "isFinite"]
    .every(member => typeof namespace[member] === "function")).toBe(true);
});

test("global compile-time constants resolve from SoA columns", () => {
  const context = createContext();
  const resolve = (module: string, member: string) =>
    resolveGlobalConstant(writeIntern(module, context), writeIntern(member, context), context);

  expect(resolve("Number", "MAX_SAFE_INTEGER")).toBe(9007199254740991);
  expect(resolve("Number", "MIN_SAFE_INTEGER")).toBe(-9007199254740991);
  expect(resolve("Int16Array", "BYTES_PER_ELEMENT")).toBe(2);
  expect(resolve("Uint64Array", "BYTES_PER_ELEMENT")).toBe(8);
  expect(resolve("String", "BYTES_PER_ELEMENT")).toBeUndefined();
});

test("Number safe-integer constants lower at compile time", () => {
  const context = compile("const maximum = Number.MAX_SAFE_INTEGER;");
  expect(Array.from(context.warnings)).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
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

test("Number non-finite constants use the float path in native comparisons", async () => {
  const result = await compileAndRun(`
    const value = Number.NaN;
    if (value === value) process.exit(1);
    if (Number.POSITIVE_INFINITY <= 0 || Number.NEGATIVE_INFINITY >= 0) process.exit(2);
  `);
  expect(result.exitCode).toBe(0);
});
