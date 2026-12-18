import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { getBuffer } from "../../src/codegen/tables";
import { SyntaxKind } from "../../src/parser/syntax";
import { createContext } from "../../src/codegen/context";
import { internAstNames } from "../../src/codegen/ast-text";
import { textEncoderTableCall } from "../../src/api/TextEncoder";
import { expr } from "../../src/codegen/eval";
import { writeIntern, writeNameLocation } from "../../src/name";

test("TextEncoder.encode lowers to a runtime byte array with length and indexed reads", () => {
  const ctx = compile(
    "const source = Bun.argv[2]; " +
    "const encoded = new TextEncoder().encode(source); " +
    "const length = encoded.length; " +
    "const first = encoded[0];",
  );
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(ctx.arrayVars[id]).toBe(1);
  expect(ctx.bufferSigned[id]).toBe(0);
  expect(ctx.bufferLengths[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TextEncoder API recognizes only a single-argument encode call", () => {
  const ctx = createContext();
  const sourceId = writeIntern("source", ctx);
  ctx.vars.push(sourceId);
  writeNameLocation(sourceId, ctx);
  const table = parse("new TextEncoder().encode(source);");
  internAstNames(table, ctx);
  const call = table.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(call).toBeGreaterThanOrEqual(0);
  expect(textEncoderTableCall(0, table, call, ctx, expr)).toBe(true);

  const unsupported = parse("new TextEncoder().encode(source, source);");
  internAstNames(unsupported, ctx);
  const unsupportedCall = unsupported.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(textEncoderTableCall(0, unsupported, unsupportedCall, ctx, expr)).toBe(false);
});
