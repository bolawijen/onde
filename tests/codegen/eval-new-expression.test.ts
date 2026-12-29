import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

test("typed array constructor allocates fixed word storage", () => {
  const ctx = compile("const words = new Uint16Array(4);");
  const id = readIntern("words", ctx);
  expect(ctx.bufferSizes[id]).toBe(2);
  expect(ctx.bufferLengths[id]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ArrayBuffer constructor allocates byte backing storage", () => {
  const ctx = compile("const buffer = new ArrayBuffer(16);");
  const id = readIntern("buffer", ctx);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(ctx.bufferLengths[id]).toBe(16);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("DataView constructor retains its backing buffer", () => {
  const ctx = compile("const buffer = new ArrayBuffer(16); const view = new DataView(buffer);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed array constructors accept zero length", () => {
  const ctx = compile("const bytes = new Uint8Array(0);");
  const id = readIntern("bytes", ctx);
  expect(ctx.bufferLengths[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("typed array constructors reject negative capacities", () => {
  const ctx = compile("const bytes = new Uint8Array(-1);");
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("error constructors lower their message payload", () => {
  const ctx = compile('throw new TypeError("invalid value");');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
