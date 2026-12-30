import { expect, test } from "bun:test";
import { compile } from "../harness";
import { moduleDefinitions } from "../../node_modules/global";

const modules = moduleDefinitions;
const moduleIndex = modules[0].indexOf("Number");

test("Number registers its complete namespace", () => {
  expect(moduleIndex).not.toBe(-1);
  const namespace = modules[2][moduleIndex];
  expect(["call", "isSafeInteger", "isInteger", "isFinite"]
    .every(member => typeof namespace[member] === "function")).toBe(true);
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
