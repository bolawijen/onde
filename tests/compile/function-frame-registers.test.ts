import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

function includesBytes(bytes: Uint8Array, needle: number[]): boolean {
  for (let start = 0; start <= bytes.length - needle.length; start++) {
    let matches = true;
    for (let i = 0; i < needle.length; i++) {
      if (bytes[start + i] !== needle[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

test("function frame prologue saves all callee-saved registers and epilogue restores them", () => {
  const ctx = compile(`
    function frame(value) {
      if (value) return value;
      return 0;
    }
    let result = frame(1);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];

  expect(includesBytes(bytes.subarray(entry), [
    0x55, 0x48, 0x89, 0xe5, 0x53,
    0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57,
  ])).toBe(true);

  expect(includesBytes(bytes.subarray(entry), [
    0x41, 0x5f, 0x41, 0x5e, 0x41, 0x5d, 0x41, 0x5c, 0x5b, 0x5d, 0xc3,
  ])).toBe(true);
});
