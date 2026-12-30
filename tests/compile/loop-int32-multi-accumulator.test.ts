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

function loopParts(bytes: Uint8Array): { body: Uint8Array; tail: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let end = bytes.length - 5; end >= 0; end--) {
    if (bytes[end] !== 0xe9) continue;
    const start = end + 5 + view.getInt32(end + 1, true);
    if (start >= 0 && start < end)
      return { body: bytes.subarray(start, end), tail: bytes.subarray(end + 5) };
  }
  throw new Error("loop backedge missing");
}

function countInt32Multiply(bytes: Uint8Array): number {
  let count = 0;
  for (let offset = 0; offset < bytes.length; offset++) {
    let cursor = offset;
    if (bytes[cursor] === 0x45) cursor++;
    if (bytes[cursor] !== 0x6b || cursor + 3 >= bytes.length) continue;
    const modrm = bytes[cursor + 1];
    if ((modrm & 0xc0) !== 0xc0 || ((modrm >>> 3) & 7) !== (modrm & 7) ||
        bytes[cursor + 2] !== 31) continue;
    count++;
    offset = cursor + 3;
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

function expectInt32Accumulators(count: number): void {
  const ctx = compileAccumulators(count);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const parts = loopParts(bytes);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(countInt32Multiply(parts.body)).toBe(count);
  expect(countSignExtensions(parts.body)).toBe(0);
  expect(countSignExtensions(parts.tail)).toBeGreaterThanOrEqual(count);
}

test("four Int32 accumulators use 32-bit arithmetic and sign-extend after the loop", () => {
  expectInt32Accumulators(4);
});

test("eight Int32 accumulators remain register-resident and use 32-bit arithmetic", () => {
  expectInt32Accumulators(8);
});
