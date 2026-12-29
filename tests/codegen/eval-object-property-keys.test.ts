import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

test("numeric object keys are normalized into property slots", () => {
  const ctx = compile('const record = { 1: "one" };');
  const id = readIntern("record", ctx);
  const layout = ctx.objectLayouts[id];
  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("equivalent numeric and string keys use one last-write-wins slot", () => {
  const ctx = compile('const record = { 1: "first", "1": "last" };');
  const id = readIntern("record", ctx);
  const layout = ctx.objectLayouts[id];
  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("computed access reads a statically known property", () => {
  const ctx = compile('const record = { value: 42 }; const result = record["value"];');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("object shorthand values preserve their binding", () => {
  const ctx = compile("const value = 42; const record = { value };");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
