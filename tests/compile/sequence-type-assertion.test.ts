import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { BYTE_ARRAY_KIND, UINT8_ARRAY_KIND } from "../../node_modules/codegen/builtin-values";

test("number array assertion carries sequence metadata", () => {
  const ctx = compile("function read(values: number[]) { const source = values as number[]; return source.length; }");
  const id = readIntern("source", ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBe(BYTE_ARRAY_KIND);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(8);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Uint8Array assertion carries byte metadata", () => {
  const ctx = compile("function read(values: Uint8Array) { const source = values as Uint8Array; return source.length; }");
  const id = readIntern("source", ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBe(UINT8_ARRAY_KIND);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
