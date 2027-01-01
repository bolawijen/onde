import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
import { moduleDefinitions } from "../../node_modules/global";
import { resolveGlobalMember, resolveGlobalObjectMember } from "../../node_modules/codegen/global-modules";
import { env } from "../../node_modules/global/process";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { writeIntern } from "../../node_modules/codegen/name";
import { resolveNumberConstant } from "../../node_modules/global/Number";
import { resolveBytesPerElementConstant as resolveInt16ArrayBytes } from "../../node_modules/global/Int16Array";
import { resolveBytesPerElementConstant as resolveUint64ArrayBytes } from "../../node_modules/global/Uint64Array";

const modules = moduleDefinitions;
const moduleIndex = modules[0].indexOf("Number");

test("global module registry stores members in aligned flat columns", () => {
  expect(modules[0].length).toBe(modules[1].length);
  expect(modules[0].length).toBe(modules[2].length);
  expect(modules[0].length).toBe(modules[3].length);
  expect(modules[4].length).toBe(modules[5].length);
  expect(modules[4].length).toBe(modules[6].length);
  expect(modules[4].length).toBe(modules[7].length);
  let nextMember = 0;
  for (let index = 0; index < modules[0].length; index++) {
    expect(modules[2][index]).toBe(nextMember);
    nextMember += modules[3][index];
  }
  expect(nextMember).toBe(modules[4].length);
});

test("Number registers its complete namespace in the flat member range", () => {
  expect(moduleIndex).not.toBe(-1);
  const start = modules[2][moduleIndex];
  const count = modules[3][moduleIndex];
  const members = modules[4].slice(start, start + count);
  const functions = modules[5].slice(start, start + count);
  expect(members).not.toContain("resolveNumberConstant");
  expect(members).not.toContain("resolveGlobalValue");
  expect(["call", "isSafeInteger", "isInteger", "isFinite"]
    .every(member => {
      const index = members.indexOf(member);
      return index >= 0 && typeof functions[index] === "function";
    })).toBe(true);
});

test("codegen global lookup reads the flat member columns", () => {
  const context = createRegistryContext();
  const resolve = (module: string, member: string) =>
    resolveGlobalMember(writeIntern(module, context), writeIntern(member, context), context);
  const start = modules[2][moduleIndex];
  const callIndex = modules[4].indexOf("call", start);
  expect(callIndex).toBeLessThan(start + modules[3][moduleIndex]);
  expect(resolve("Number", "call")).toBe(modules[5][callIndex]);
  expect(resolve("Number", "not-a-member")).toBeUndefined();
  expect(resolve("missing", "call")).toBeUndefined();
});

test("internal API resolvers stay out of runtime module members", () => {
  const memberNames = (name: string) => {
    const index = modules[0].indexOf(name);
    const start = modules[2][index];
    return modules[4].slice(start, start + modules[3][index]);
  };
  expect(memberNames("process")).toContain("env");
  expect(memberNames("process")).not.toContain("resolveEnvironmentConstant");
  for (const name of [
    "Int8Array", "Uint8Array", "Int16Array", "Uint16Array",
    "Int32Array", "Uint32Array", "Uint64Array",
  ])
    expect(memberNames(name)).not.toContain("resolveBytesPerElementConstant");
});

test("process env stays registered as an object value", () => {
  const context = createRegistryContext();
  const processId = writeIntern("process", context);
  const envId = writeIntern("env", context);
  expect(resolveGlobalMember(processId, envId, context)).toBeUndefined();
  expect(resolveGlobalObjectMember(processId, envId, context)).toBe(env);
});

test("global compile-time constants resolve from owning API modules", () => {
  const context = createRegistryContext();
  const numberConstant = (member: string) =>
    resolveNumberConstant(writeIntern("Number", context), writeIntern(member, context), context);
  const typedArrayConstant = (resolve: typeof resolveInt16ArrayBytes, module: string) =>
    resolve(writeIntern(module, context), writeIntern("BYTES_PER_ELEMENT", context), context);

  expect(numberConstant("MAX_SAFE_INTEGER")).toBe(9007199254740991);
  expect(numberConstant("MIN_SAFE_INTEGER")).toBe(-9007199254740991);
  expect(typedArrayConstant(resolveInt16ArrayBytes, "Int16Array")).toBe(2);
  expect(typedArrayConstant(resolveUint64ArrayBytes, "Uint64Array")).toBe(8);
  expect(numberConstant("BYTES_PER_ELEMENT")).toBeUndefined();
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

function createRegistryContext() {
  const context = createContext();
  context.currentParseContext = createParseContext(new Bytes());
  return context;
}
