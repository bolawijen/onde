import { expect, test } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { byteInstanceCapacity } from "../../src/codegen/bytes";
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
