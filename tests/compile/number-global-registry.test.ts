import { expect, test } from "bun:test";
import { compile } from "../harness";
import { moduleDefinitions } from "../../node_modules/global";
import { loadModules } from "../../node_modules/compiler/plugin";

const modules = loadModules(moduleDefinitions);
const moduleIndex = modules[0].indexOf("Number");

test("Number registers safe-integer and numeric predicates", () => {
  expect(moduleIndex).not.toBe(-1);
  const start = modules[2][moduleIndex], count = modules[3][moduleIndex];
  expect(modules[4].slice(start, start + count))
    .toEqual(["call", "isSafeInteger", "isInteger", "isFinite"]);
  expect(modules[5].slice(start, start + count)).toHaveLength(4);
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
