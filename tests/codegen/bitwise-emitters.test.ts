import { expect, test } from "bun:test";
import createContext from "../../src/node_modules/compiler/context";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import {
  bitwise32Reg, bitwise32Imm,
  shiftLeftImm, shiftRightArithmeticImm,
  shiftLeft32Imm, shiftRight32ArithmeticImm, shiftRight32LogicalImm,
  shiftLeft32Cl, shiftRight32ArithmeticCl, shiftRight32LogicalCl,
  bitwiseNot, bitwiseNot32,
} from "../../src/node_modules/compiler/bitwise";

test("shift immediate encodings preserve width and extended registers", () => {
  const cases = [
    [shiftLeftImm, 9, 1, [0x49, 0xc1, 0xe1, 0x01]],
    [shiftRightArithmeticImm, 9, 63, [0x49, 0xc1, 0xf9, 0x3f]],
    [shiftLeft32Imm, 9, 1, [0x41, 0xc1, 0xe1, 0x01]],
    [shiftRight32ArithmeticImm, 9, 31, [0x41, 0xc1, 0xf9, 0x1f]],
    [shiftRight32LogicalImm, 9, 31, [0x41, 0xc1, 0xe9, 0x1f]],
  ] as const;

  for (const [emit, reg, amount, expected] of cases) {
    const ctx = createContext();
    emit(reg, amount, ctx);
    expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual(expected);
  }
});

test("shift-by-CL encodings preserve operation extensions and REX.B", () => {
  const cases = [
    [shiftLeft32Cl, [0x41, 0xd3, 0xe1]],
    [shiftRight32ArithmeticCl, [0x41, 0xd3, 0xf9]],
    [shiftRight32LogicalCl, [0x41, 0xd3, 0xe9]],
  ] as const;

  for (const [emit, expected] of cases) {
    const ctx = createContext();
    emit(9, ctx);
    expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual(expected);
  }
});

test("shift immediate amounts enforce operand-width bounds", () => {
  for (const emit of [shiftLeftImm, shiftRightArithmeticImm]) {
    expect(() => emit(0, 0, createContext())).toThrow(RangeError);
    expect(() => emit(0, 64, createContext())).toThrow(RangeError);
    expect(() => emit(0, 1.5, createContext())).toThrow(RangeError);
  }

  for (const emit of [shiftLeft32Imm, shiftRight32ArithmeticImm, shiftRight32LogicalImm]) {
    const zero = createContext();
    emit(9, 0, zero);
    expect(zero.instructs.length).toBe(0);
    expect(() => emit(0, -1, createContext())).toThrow(RangeError);
    expect(() => emit(0, 32, createContext())).toThrow(RangeError);
    expect(() => emit(0, 1.5, createContext())).toThrow(RangeError);
  }
});

test("NOT encodings handle extended registers and Int32 sign extension", () => {
  const wide = createContext();
  bitwiseNot(9, wide);
  expect(Array.from(wide.instructs.buffer.slice(0, wide.instructs.length)))
    .toEqual([0x49, 0xf7, 0xd1]);

  const int32 = createContext();
  bitwiseNot32(9, int32);
  expect(Array.from(int32.instructs.buffer.slice(0, int32.instructs.length)))
    .toEqual([0x41, 0xf7, 0xd1, 0x4d, 0x63, 0xc9]);
});

test("shift and NOT emitters reject out-of-range registers", () => {
  const emitters = [
    (ctx: ReturnType<typeof createContext>) => shiftLeftImm(16, 1, ctx),
    (ctx: ReturnType<typeof createContext>) => shiftRightArithmeticImm(-1, 1, ctx),
    (ctx: ReturnType<typeof createContext>) => shiftLeft32Imm(16, 1, ctx),
    (ctx: ReturnType<typeof createContext>) => shiftRight32LogicalImm(-1, 1, ctx),
    (ctx: ReturnType<typeof createContext>) => shiftLeft32Cl(16, ctx),
    (ctx: ReturnType<typeof createContext>) => shiftRight32ArithmeticCl(-1, ctx),
    (ctx: ReturnType<typeof createContext>) => bitwiseNot(16, ctx),
    (ctx: ReturnType<typeof createContext>) => bitwiseNot32(-1, ctx),
  ];

  for (const emit of emitters)
    expect(() => emit(createContext())).toThrow(RangeError);
});


test("32-bit emitters omit redundant bare REX prefixes for low registers", () => {
  const reg = createContext();
  bitwise32Reg(SyntaxKind.AmpersandToken, 0, 1, reg);
  expect(Array.from(reg.instructs.buffer.slice(0, reg.instructs.length))).toEqual([0x21, 0xc8]);

  const imm = createContext();
  bitwise32Imm(SyntaxKind.AmpersandToken, 0, 0xff, imm);
  expect(Array.from(imm.instructs.buffer.slice(0, imm.instructs.length)))
    .toEqual([0x81, 0xe0, 0xff, 0x00, 0x00, 0x00]);

  const shift = createContext();
  shiftLeft32Imm(0, 1, shift);
  expect(Array.from(shift.instructs.buffer.slice(0, shift.instructs.length)))
    .toEqual([0xc1, 0xe0, 0x01]);

  const cl = createContext();
  shiftRight32LogicalCl(0, cl);
  expect(Array.from(cl.instructs.buffer.slice(0, cl.instructs.length)))
    .toEqual([0xd3, 0xe8]);

  const not = createContext();
  bitwiseNot32(0, not);
  expect(Array.from(not.instructs.buffer.slice(0, not.instructs.length)))
    .toEqual([0xf7, 0xd0, 0x48, 0x63, 0xc0]);
});
