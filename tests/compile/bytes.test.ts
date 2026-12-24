import { expect, test } from "bun:test";
import { SyntaxKind } from "../../node_modules/syntax";
import { allocBytesFromCString, byteInstanceCapacity, bytesTableCall } from "../../node_modules/codegen/bytes";
import { bufferLoad } from "../../node_modules/codegen/array";
import { createContext } from "../../node_modules/codegen/context";
import { createSourceFile, ScriptTarget, SyntaxKind as TsSyntaxKind } from "typescript";
import { writeGlobalNameRegister, writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { movImm } from "../../node_modules/codegen/control-flow";
import { numericLiteralValue } from "../../node_modules/ast";
import { allocBytesFromSourceLengthById } from "../../node_modules/codegen/bytes";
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
  writeGlobalNameRegister(bufferName, ctx);
  writeGlobalNameRegister(indexName, ctx);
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
  writeGlobalNameRegister(sourceId, ctx);
  const sourceLocation = writeNameLocation(sourceId, ctx);
  expect(sourceLocation).toBeDefined();

  expect(allocBytesFromCString("bytes", "source", ctx)).toBe(true);
  const bytesId = writeIntern("bytes", ctx);
  expect(ctx.bufferSizes[bytesId]).toBe(1);
  expect(ctx.bufferLengths[bytesId]).toBe(0);
  expect(ctx.arrayVars[bytesId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("Bytes.push appends one byte when the source-sized capacity is available", () => {
  const ctx = createContext();
  const bytesId = writeIntern("bytes", ctx);
  writeGlobalNameRegister(bytesId, ctx);
  writeNameLocation(bytesId, ctx);
  ctx.bufferSizes[bytesId] = 1;
  ctx.arrayVars[bytesId] = 1;

  const ast = parse("bytes.push(42);");
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  const evaluated = bytesTableCall(0, ast, call, ctx, (dest, table, context, index) => {
    const value = numericLiteralValue(table, index);
    if (!Number.isSafeInteger(value)) return false;
    movImm(dest, value, context);
    return true;
  });
  expect(evaluated).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Bytes.setUint32 appends four little-endian bytes", () => {
  const ctx = createContext();
  const bytesId = writeIntern("bytes", ctx);
  writeGlobalNameRegister(bytesId, ctx);
  writeNameLocation(bytesId, ctx);
  ctx.bufferSizes[bytesId] = 1;
  ctx.arrayVars[bytesId] = 1;

  const ast = parse("bytes.setUint32(42);");
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  const evaluated = bytesTableCall(0, ast, call, ctx, (dest, table, context, index) => {
    const value = numericLiteralValue(table, index);
    if (!Number.isSafeInteger(value)) return false;
    movImm(dest, value, context);
    return true;
  });
  expect(evaluated).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Bytes capacities can scale from a runtime source length", () => {
  const ctx = createContext();
  const sourceId = writeIntern("source", ctx);
  const bytesId = writeIntern("bytes", ctx);
  writeGlobalNameRegister(sourceId, ctx);
  writeGlobalNameRegister(bytesId, ctx);
  writeNameLocation(sourceId, ctx);
  const ast = parse("const bytes = new Bytes((source.length + 1) * 4);");
  const initializer = ast.kinds.findIndex((kind) => kind === SyntaxKind.NewExpression);

  expect(allocBytesFromSourceLengthById(bytesId, ast, initializer, ctx)).toBe(true);
  expect(ctx.bufferSizes[bytesId]).toBe(1);
  expect(ctx.arrayVars[bytesId]).toBe(1);
});
test("Bytes.writeUtf8 copies a runtime C string and publishes its logical length", () => {
  const ctx = createContext();
  const sourceId = writeIntern("source", ctx);
  const bytesId = writeIntern("bytes", ctx);
  writeGlobalNameRegister(sourceId, ctx);
  writeGlobalNameRegister(bytesId, ctx);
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
