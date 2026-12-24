import { expect, test } from "bun:test";
import { compile } from "../harness";

function containsBytes(source: Uint8Array, expected: Uint8Array): boolean {
  for (let start = 0; start + expected.length <= source.length; start++) {
    let matches = true;
    for (let offset = 0; offset < expected.length; offset++) {
      if (source[start + offset] !== expected[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

test("console.log compiles its string literal into stdout instructions", () => {
  const ctx = compile('console.log("hello, world");');
  const instructions = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const data = ctx.internPool.buffer.subarray(0, ctx.internPool.length);
  const message = new TextEncoder().encode("hello, world\n");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(containsBytes(data, message)).toBe(true);
  expect(containsBytes(instructions, new Uint8Array([0xb8, 0x01, 0x00, 0x00, 0x00]))).toBe(true);
  expect(containsBytes(instructions, new Uint8Array([0xbf, 0x01, 0x00, 0x00, 0x00]))).toBe(true);
  expect(containsBytes(instructions, new Uint8Array([0x0f, 0x05]))).toBe(true);
});
