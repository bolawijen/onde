import { expect, test } from "bun:test";
import { Bytes } from "../../src/bytes";
import { nodeLength } from "../../src/parser/ast";
import { parse } from "../../src/parser/parse";
import { SyntaxKind } from "../../src/parser/syntax";

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

test("native parser reads only the logical length of a wrapped buffer", () => {
  const source = "let value = 42;";
  const buffer = new Uint8Array(64).fill(0xff);
  buffer.set(utf8(source));
  const bytes = new Bytes(buffer, source.length);
  const ast = parse(bytes);

  expect(ast.source).toBe(bytes);
  expect(ast.kinds[0]).toBe(SyntaxKind.SourceFile);
  expect(ast.nodeCount).toBe(5);
  expect(nodeLength(ast, 0)).toBe(source.length);
});

test("native parser reports truncation at the logical end, ignoring backing bytes", () => {
  const buffer = utf8("const value = 42;");
  const truncated = new Bytes(buffer, "const".length);

  expect(() => parse(truncated)).toThrow(SyntaxError);
});

test("native parser handles empty and exact-capacity wrapped buffers", () => {
  const empty = parse(new Bytes(new Uint8Array(0), 0));
  const text = "value;";
  const exact = parse(new Bytes(utf8(text)));

  expect(empty.nodeCount).toBe(1);
  expect(nodeLength(empty, 0)).toBe(0);
  expect(exact.source.length).toBe(text.length);
  expect(nodeLength(exact, 0)).toBe(text.length);
});
