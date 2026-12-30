import { expect, test } from "bun:test";
import { compile } from "../harness";

function containsBytes(bytes: Uint8Array, sequence: number[]): boolean {
  for (let start = 0; start <= bytes.length - sequence.length; start++) {
    let matches = true;
    for (let index = 0; index < sequence.length; index++)
      if (bytes[start + index] !== sequence[index]) { matches = false; break; }
    if (matches) return true;
  }
  return false;
}

test("bitwise OR zero keeps ToInt32 normalization without OR immediate zero", () => {
  const ctx = compile("function normalize(value: number): number { return value | 0; }");
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(containsBytes(bytes, [0x48, 0x63, 0xc0])).toBe(true);
  expect(containsBytes(bytes, [0x48, 0x81, 0xc8, 0, 0, 0, 0])).toBe(false);
});
