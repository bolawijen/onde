import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readGlobalNameOffset, readIntern } from "../../node_modules/codegen/name";

function assertPrimitive(name: string, source: string, bytes: number[]): void {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const id = readIntern(name, ctx);
  const offset = readGlobalNameOffset(id, ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(offset).toBeDefined();
  expect(Array.from(ctx.internPool.buffer.subarray(offset!, offset! + 8))).toEqual(bytes);
  expect(ctx.patchIndexes).toContain(offset);
}

test("NaN is stored in its identifier data slot", () => {
  assertPrimitive("NaN", "function getNaN() { return NaN; } getNaN();",
    [0, 0, 0, 0, 0, 0, 0xf8, 0x7f]);
});

test("Infinity is stored in its identifier data slot", () => {
  assertPrimitive("Infinity", "function getInfinity() { return Infinity; } getInfinity();",
    [0, 0, 0, 0, 0, 0, 0xf0, 0x7f]);
});
