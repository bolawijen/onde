import { expect, test } from "bun:test";
import { readIntern } from "../../node_modules/codegen/name";
import { compile } from "../harness";

test("numeric array declarations allocate word storage", () => {
  const ctx = compile("const values = [1, 2, 3];");
  const id = readIntern("values", ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBe(1);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(8);
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(3);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("nested array declarations allocate child storage", () => {
  const ctx = compile("const values = [1, [2, [3]], 4];");
  const id = readIntern("values", ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(3);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array declarations expand nested literal spreads", () => {
  const ctx = compile("const values = [1, ...[2, ...[3]], 4];");
  const id = readIntern("values", ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array declarations reject runtime spreads", () => {
  const ctx = compile("let source = [1, 2]; const values = [...source];");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("typed array declarations allocate their element width", () => {
  const ctx = compile("const words = new Uint16Array(4);");
  const id = readIntern("words", ctx);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(2);
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array reads lower a fixed element index", () => {
  const ctx = compile("const values = [1, 2]; const selected = values[0];");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
