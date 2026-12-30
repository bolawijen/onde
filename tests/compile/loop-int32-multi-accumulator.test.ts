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

function countInt32Multiply(bytes: Uint8Array): number {
  let count = 0;
  for (let register = 0; register < 16; register++) {
    const low = register & 7;
    count += countBytes(bytes, [
      ...(register >= 8 ? [0x45] : []), 0x6b, 0xc0 | (low << 3) | low, 31,
    ]);
  }
  return count;
}

function countSignExtensions(bytes: Uint8Array): number {
  let count = 0;
  for (let register = 0; register < 16; register++) {
    const low = register & 7;
    count += countBytes(bytes, [
      register >= 8 ? 0x4d : 0x48, 0x63, 0xc0 | (low << 3) | low,
    ]);
  }
  return count;
}

function compileAccumulators(count: number) {
  const declarations = Array.from({ length: count }, (_, index) =>
    `let acc${index} = ${100 + index} | 0;`).join("\n");
  const updates = Array.from({ length: count }, (_, index) =>
    `acc${index} = (acc${index} * 31 + addend) | 0;`).join("\n");
  return compile(`
    let addend = 42 | 0;
    ${declarations}
    for (let i = 0; i < 100; i++) {
      ${updates}
    }
  `, { flags: FLAG_REGISTER_ONLY_GLOBALS });
}

test("four Int32 accumulators use 32-bit arithmetic and sign-extend after the loop", () => {
  const ctx = compileAccumulators(4);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(countInt32Multiply(bytes)).toBe(4);
  expect(countSignExtensions(bytes)).toBeGreaterThanOrEqual(4);
});

test("eight Int32 accumulators remain register-resident and use 32-bit arithmetic", () => {
  const ctx = compileAccumulators(8);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(countInt32Multiply(bytes)).toBe(8);
  expect(countSignExtensions(bytes)).toBeGreaterThanOrEqual(8);
});
