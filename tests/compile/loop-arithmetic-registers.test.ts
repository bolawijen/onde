import { expect, test } from "bun:test";
import { FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { Bytes } from "../../node_modules/bytes";
import { createParseContext } from "../../node_modules/parser/parse";
import { readIntern } from "../../node_modules/codegen/name";
import { int32AccumulatorTargets } from "../../node_modules/compiler/int32-accumulator";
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
});

test("Int32 multiply-add loop uses 32-bit operations and defers sign extension", () => {
  const ctx = compile(`
    let x = 105 | 0;
    let y = 42 | 0;
    for (let i = 0; i < 100; i++) {
      x = (x * 31 + y) | 0;
    }
  `, { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const scanSource = new TextEncoder().encode(`
    for (let i = 0; i < 100; i++) {
      x = (x * 31 + y) | 0;
    }
  `);
  const initial = compile("let x = 105 | 0; let y = 42 | 0;", {
    flags: FLAG_REGISTER_ONLY_GLOBALS,
  });
  const xId = readIntern("x", ctx);
  const yId = readIntern("y", ctx);
  expect(ctx.currentParseContext!.int32Vars[xId]).toBe(1);
  expect(ctx.currentParseContext!.int32Vars[yId]).toBe(1);
  const scan = createParseContext(new Bytes(scanSource));
  const headerEnd = new TextDecoder().decode(scanSource).indexOf("; i < 100;") + 1;
  scan.index = headerEnd;
  const targets: number[] = [];
  expect(int32AccumulatorTargets(scan, initial, targets)).toBe(true);
  expect(targets).toEqual([readIntern("x", initial)]);
  const registers = [0, 2, 3, 6, 7, 8, 9, 12, 13, 14, 15];
  const modrm = (destination: number, source: number) =>
    0xc0 | ((source & 7) << 3) | (destination & 7);
  const hasInt32Multiply = registers.some(register => countBytes(bytes,
    [...(register >= 8 ? [0x45] : []), 0x6b, modrm(register, register), 31]) === 1);
  const hasMatchingInt32Add = registers.some(register => countBytes(bytes, [
    ...(register >= 8 ? [0x41] : []), 0x83, 0xc0 | (register & 7), 42,
  ]) === 1) || registers.some(destination =>
    registers.some(source => source !== destination && countBytes(bytes, [
      ...(source >= 8 || destination >= 8
        ? [0x40 | (source >= 8 ? 4 : 0) | (destination >= 8 ? 1 : 0)] : []),
      0x01, modrm(destination, source),
    ]) === 1));
  const allRegisters = Array.from({ length: 16 }, (_, register) => register);
  const signExtensionCount = allRegisters.reduce((count, register) => count +
    countBytes(bytes, [...(register >= 8 ? [0x4d] : [0x48]), 0x63, modrm(register, register)]), 0);
  const code = Buffer.from(bytes);
  const signExtensionPosition = allRegisters.map(register => code.indexOf(Buffer.from([
    ...(register >= 8 ? [0x4d] : [0x48]), 0x63, modrm(register, register),
  ]))).find(position => position >= 0) ?? -1;
  const backEdge = Array.from(code.keys()).find(position => code[position] === 0xe9 &&
    position + 5 + code.readInt32LE(position + 1) < position) ?? -1;
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.currentParseContext!.int32Vars.filter(value => value === 1).length).toBeGreaterThanOrEqual(1);
  expect(hasInt32Multiply).toBe(true);
  expect(hasMatchingInt32Add).toBe(true);
  expect(signExtensionCount).toBe(1);
  expect(backEdge).toBeGreaterThanOrEqual(0);
  expect(signExtensionPosition).toBeGreaterThan(backEdge);
});
