import { expect, test } from "bun:test";
import { compile } from "../../harness";
import { readIntern } from "../../../node_modules/codegen/name";

test("object declarations register a property layout", () => {
  const ctx = compile("const record = { value: 42 };");
  const id = readIntern("record", ctx);
  expect(ctx.currentParseContext!.objectLayouts[id]).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropCounts[ctx.currentParseContext!.objectLayouts[id]]).toBe(1);
});

test("nested object properties preserve child layouts", () => {
  const ctx = compile("const record = { child: { value: 42 } };");
  const id = readIntern("record", ctx);
  expect(ctx.currentParseContext!.objectLayouts[id]).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("byte instance layouts are registered for Bytes parameters", () => {
  const ctx = compile("function read(bytes: Bytes) { return bytes.buffer.length; }");
  const id = readIntern("bytes", ctx);
  expect(ctx.currentParseContext!.objectLayouts[id]).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
