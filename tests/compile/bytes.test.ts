import { expect, test } from "bun:test";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { allocBytesFromCString, byteInstanceCapacity, bytesTableCall } from "../../src/node_modules/compiler/bytes";
import { bufferLoad } from "../../src/node_modules/compiler/array";
import { createContext } from "../../src/node_modules/compiler/context";
import { createSourceFile, ScriptTarget, SyntaxKind as TsSyntaxKind } from "typescript";
import { writeIntern, writeNameLocation } from "../../src/name";
import { parse } from "../harness";

function capacity(source: string): number | undefined {
  const ast = parse(source);
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.NewExpression);
  return index < 0 ? undefined : byteInstanceCapacity(ast, index);
}

test("Bytes and Uint8Array accept a single non-negative integer capacity", () => {
  expect(capacity("new Bytes(0)")).toBe(0);
  expect(capacity("new Bytes(32)")).toBe(32);
  expect(capacity("new Uint8Array(16)")).toBe(16);
});

test("byte constructors reject invalid capacities and unsupported forms", () => {
  expect(capacity("new Bytes(-1)")).toBeUndefined();
  expect(capacity("new Bytes(1.5)")).toBeUndefined();
  expect(capacity("new Bytes()")).toBeUndefined();
  expect(capacity("new Bytes(8, 16)")).toBeUndefined();
  expect(capacity("new Bytes(size)")).toBeUndefined();
  expect(capacity("new Uint8Array(-4)")).toBeUndefined();
});


test("buffer lowering resolves dynamic index names through the active compiler context", () => {
  const ctx = createContext();
  const bufferName = writeIntern("buffer", ctx);
  const indexName = writeIntern("index", ctx);
  ctx.vars.push(bufferName, indexName);
  ctx.bufferSizes[bufferName] = 1;
  ctx.bufferSigned[bufferName] = 0;

  const source = createSourceFile("buffer.ts", "buffer[index]", ScriptTarget.Latest, true);
  const access = source.statements[0].kind === TsSyntaxKind.ExpressionStatement
    ? (source.statements[0] as import("typescript").ExpressionStatement).expression as import("typescript").ElementAccessExpression
    : undefined;

  expect(access).toBeDefined();
  expect(bufferLoad(0, "buffer", access!.argumentExpression, bufferName, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("Bytes(source.length) emits a runtime-sized byte buffer", () => {
  const ctx = createContext();
  const sourceId = writeIntern("source", ctx);
  ctx.vars.push(sourceId);
  const sourceLocation = writeNameLocation(sourceId, ctx);
  expect(sourceLocation).toBeDefined();

  expect(allocBytesFromCString("bytes", "source", ctx)).toBe(true);
  const bytesId = writeIntern("bytes", ctx);
  expect(ctx.bufferSizes[bytesId]).toBe(1);
  expect(ctx.bufferLengths[bytesId]).toBe(0);
  expect(ctx.arrayVars[bytesId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("Bytes.writeUtf8 copies a runtime C string and publishes its logical length", () => {
  const ctx = createContext();
  const sourceId = writeIntern("source", ctx);
  const bytesId = writeIntern("bytes", ctx);
  ctx.vars.push(sourceId, bytesId);
  writeNameLocation(sourceId, ctx);
  writeNameLocation(bytesId, ctx);
  ctx.bufferSizes[bytesId] = 1;
  ctx.bufferLengths[bytesId] = 0;
  ctx.arrayVars[bytesId] = 1;

  const ast = parse("bytes.writeUtf8(source);");
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(bytesTableCall(0, ast, call, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
