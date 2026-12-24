import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { nodeLength } from "../../node_modules/ast";
import { parse, parseBuffer } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

test("parser reads only the logical length of a wrapped buffer", () => {
  const source = "let value = 42;";
  const buffer = new Uint8Array(64).fill(0xff);
  buffer.set(utf8(source));
  const bytes = new Bytes(buffer, source.length);
  const ast = parse(bytes);

  expect(ast.source).toBe(bytes);
  expect(ast.kinds[0]).toBe(SyntaxKind.SourceFile);
  expect(ast.nodeCount[0]).toBe(6);
  expect(nodeLength(ast, 0)).toBe(source.length);
});

test("parser reports truncation at the logical end, ignoring backing bytes", () => {
  const buffer = utf8("const value = 42;");
  const truncated = new Bytes(buffer, "const".length);

  expect(() => parse(truncated)).toThrow(SyntaxError);
});

test("parseBuffer wraps raw input without copying or reading unused capacity", () => {
  const source = "let value = 42;";
  const buffer = new Uint8Array(64).fill(0xff);
  buffer.set(utf8(source));
  const ast = parseBuffer(buffer, source.length);

  expect(ast.source.buffer).toBe(buffer);
  expect(nodeLength(ast, 0)).toBe(source.length);
});

test("parseBuffer rejects invalid logical lengths", () => {
  const buffer = new Uint8Array(4);

  expect(() => parseBuffer(buffer, -1)).toThrow(RangeError);
  expect(() => parseBuffer(buffer, 5)).toThrow(RangeError);
});

test("parser handles empty and exact-capacity wrapped buffers", () => {
  const empty = parseBuffer(new Uint8Array(0), 0);
  const text = "value;";
  const exact = parse(new Bytes(utf8(text)));

  expect(empty.nodeCount[0]).toBe(1);
  expect(nodeLength(empty, 0)).toBe(0);
  expect(exact.source.length).toBe(text.length);
  expect(nodeLength(exact, 0)).toBe(text.length);
});
