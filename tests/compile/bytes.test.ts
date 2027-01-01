import { expect, test } from "bun:test";
import { compile } from "../harness";
import { UINT8_ARRAY_KIND } from "../../node_modules/codegen/builtin-values";
import { allocArrayBufferById, allocBytesFromCString, allocDynamicBytes, allocTypedArrayByName, ensureByteInstanceLayout } from "../../node_modules/codegen/bytes";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { readIntern, writeGlobalNameRegister, writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { objectPropertySlot, PROP_BOOLEAN, PROP_NUMBER, PROP_OBJECT } from "../../node_modules/codegen/tables";

function createSymbolContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}

test("byte instances share the buffer and length object layout", () => {
  const ctx = createSymbolContext();
  const layout = ensureByteInstanceLayout(ctx);

  expect(layout).toBeDefined();
  expect(ensureByteInstanceLayout(ctx, layout)).toBe(layout);
  expect(ctx.objectPropCounts[layout!]).toBe(3);
  const brand = objectPropertySlot(layout!, "brand", ctx);
  const buffer = objectPropertySlot(layout!, "buffer", ctx);
  const length = objectPropertySlot(layout!, "length", ctx);
  expect(ctx.objectPropValueTypes[brand]).toBe(PROP_BOOLEAN);
  expect(ctx.objectPropValues[brand]).toBe(1);
  expect(ctx.objectPropValueTypes[buffer]).toBe(PROP_OBJECT);
  expect(ctx.objectPropValueTypes[length]).toBe(PROP_NUMBER);
});

test("dynamic Bytes allocation records byte storage and starts empty", () => {
  const ctx = createSymbolContext();
  expect(allocDynamicBytes("bytes", 32, ctx)).toBe(true);

  const bytesId = readIntern("bytes", ctx);
  expect(ctx.currentParseContext!.bufferSizes[bytesId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[bytesId]).toBe(0);
  expect(ctx.currentParseContext!.arrayVars[bytesId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("dynamic Bytes allocation rejects invalid capacities", () => {
  for (const capacity of [-1, 1.5, Number.MAX_SAFE_INTEGER]) {
    expect(allocDynamicBytes("bytes", capacity, createSymbolContext())).toBe(false);
  }
});

test("ArrayBuffer allocation records its fixed byte length", () => {
  const ctx = createSymbolContext();
  const bufferId = writeIntern("buffer", ctx);

  expect(allocArrayBufferById(bufferId, 12, ctx)).toBe(true);
  expect(ctx.currentParseContext!.bufferSizes[bufferId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[bufferId]).toBe(12);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed byte arrays retain their element width and count", () => {
  const ctx = createSymbolContext();

  expect(allocTypedArrayByName("words", "Uint32Array", 4, ctx)).toBe(true);
  const wordsId = readIntern("words", ctx);
  expect(ctx.currentParseContext!.bufferSizes[wordsId]).toBe(4);
  expect(ctx.currentParseContext!.bufferLengths[wordsId]).toBe(4);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Bytes allocation from a runtime C string registers byte storage", () => {
  const ctx = createSymbolContext();
  const sourceId = writeIntern("source", ctx);
  writeGlobalNameRegister(sourceId, ctx);
  writeNameLocation(sourceId, ctx);

  expect(allocBytesFromCString("bytes", "source", ctx)).toBe(true);
  const bytesId = readIntern("bytes", ctx);
  expect(ctx.currentParseContext!.bufferSizes[bytesId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[bytesId]).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
 
test("Bytes buffer aliases retain Uint8Array indexing metadata", () => {
  const ctx = compile("function read(bytes: Bytes): number { const buffer = bytes.buffer; return buffer[0]; }");
  const bufferId = readIntern("buffer", ctx);
  expect(ctx.currentParseContext!.arrayVars[bufferId]).toBe(UINT8_ARRAY_KIND);
  expect(ctx.currentParseContext!.bufferSizes[bufferId]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
