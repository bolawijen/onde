import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { parseStage0 } from "../support/stage0";

test("typed array constructor allocates fixed word storage", () => {
  const ctx = compile("const words = new Uint16Array(4);");
  const id = readIntern("words", ctx);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(2);
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ArrayBuffer constructor allocates byte backing storage", () => {
  const ctx = compile("const buffer = new ArrayBuffer(16);");
  const id = readIntern("buffer", ctx);
  expect(ctx.currentParseContext!.bufferSizes[id]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(16);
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
  expect(ctx.currentParseContext!.bufferLengths[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Stage0 parser preserves a negative typed-array capacity expression", () => {
  const file = parseStage0("const bytes = new Uint8Array(-1);");
  const init = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.NewExpression;
  expect(init.arguments?.length).toBe(1);
  expect(init.arguments?.[0].kind).toBe(ts.SyntaxKind.PrefixUnaryExpression);
});

test("error constructors lower their message payload", () => {
  const ctx = compile('throw new TypeError("invalid value");');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
