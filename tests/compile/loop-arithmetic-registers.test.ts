import { expect, test } from "bun:test";
import { FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { compile } from "../harness";

function countBytes(bytes: Uint8Array, sequence: number[]): number {
  let count = 0;
  for (let start = 0; start <= bytes.length - sequence.length; start++) {
    let matches = true;
    for (let index = 0; index < sequence.length; index++)
      if (bytes[start + index] !== sequence[index]) { matches = false; break; }
    if (matches) count++;
  }
  return count;
}

test("multiply-add loop keeps leaf operands in registers without stack saves", () => {
  const ctx = compile(`
    let x = 105;
    let y = 42;
    for (let i = 0; i < 100; i++) {
      x = (x * 31 + y) | 0;
    }
  `, { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(countBytes(bytes, [0x48, 0x83, 0xec, 0x08])).toBe(0);
  expect(countBytes(bytes, [0x48, 0x83, 0xc4, 0x08])).toBe(0);
  expect(ctx.nameLocationRegisters.filter(register => register >= 0)).toHaveLength(3);
  expect(ctx.nameLocationOffsets.every(offset => offset === -1)).toBe(true);
  expect(countBytes(bytes, [0x83, 0xc8, 0x00])).toBe(0);
  expect(countBytes(bytes, [0x49, 0x89, 0xc4])).toBe(0);
});
