import { expect, test } from "bun:test";
import createContext from "../../src/node_modules/compiler/context";
import {
  shiftLeftImm, shiftRightArithmeticImm,
  shiftLeft32Imm, shiftRight32ArithmeticImm, shiftRight32LogicalImm,
  shiftLeft32Cl, shiftRight32ArithmeticCl, shiftRight32LogicalCl,
  bitwiseNot, bitwiseNot32,
} from "../../src/node_modules/compiler/bitwise";

function emitted(emit: (ctx: ReturnType<typeof createContext>) => void): number[] {
  const ctx = createContext();
  emit(ctx);
  return Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length));
}

test("64-bit shifts encode R8 and R15 through REX.B and ModRM", () => {
  expect(emitted((ctx) => shiftLeftImm(8, 1, ctx))).toEqual([0x49, 0xc1, 0xe0, 0x01]);
  expect(emitted((ctx) => shiftLeftImm(15, 63, ctx))).toEqual([0x49, 0xc1, 0xe7, 0x3f]);
  expect(emitted((ctx) => shiftRightArithmeticImm(8, 1, ctx))).toEqual([0x49, 0xc1, 0xf8, 0x01]);
  expect(emitted((ctx) => shiftRightArithmeticImm(15, 63, ctx))).toEqual([0x49, 0xc1, 0xff, 0x3f]);
});

test("32-bit immediate shifts encode R8 and R15 correctly", () => {
  expect(emitted((ctx) => shiftLeft32Imm(8, 1, ctx))).toEqual([0x41, 0xc1, 0xe0, 0x01]);
  expect(emitted((ctx) => shiftLeft32Imm(15, 31, ctx))).toEqual([0x41, 0xc1, 0xe7, 0x1f]);
  expect(emitted((ctx) => shiftRight32ArithmeticImm(8, 1, ctx))).toEqual([0x41, 0xc1, 0xf8, 0x01]);
  expect(emitted((ctx) => shiftRight32ArithmeticImm(15, 31, ctx))).toEqual([0x41, 0xc1, 0xff, 0x1f]);
  expect(emitted((ctx) => shiftRight32LogicalImm(8, 1, ctx))).toEqual([0x41, 0xc1, 0xe8, 0x01]);
  expect(emitted((ctx) => shiftRight32LogicalImm(15, 31, ctx))).toEqual([0x41, 0xc1, 0xef, 0x1f]);
});

test("32-bit CL shifts encode R8 and R15 correctly", () => {
  expect(emitted((ctx) => shiftLeft32Cl(8, ctx))).toEqual([0x41, 0xd3, 0xe0]);
  expect(emitted((ctx) => shiftLeft32Cl(15, ctx))).toEqual([0x41, 0xd3, 0xe7]);
  expect(emitted((ctx) => shiftRight32ArithmeticCl(8, ctx))).toEqual([0x41, 0xd3, 0xf8]);
  expect(emitted((ctx) => shiftRight32ArithmeticCl(15, ctx))).toEqual([0x41, 0xd3, 0xff]);
  expect(emitted((ctx) => shiftRight32LogicalCl(8, ctx))).toEqual([0x41, 0xd3, 0xe8]);
  expect(emitted((ctx) => shiftRight32LogicalCl(15, ctx))).toEqual([0x41, 0xd3, 0xef]);
});

test("NOT encodings include both REX extension bits for R8 and R15", () => {
  expect(emitted((ctx) => bitwiseNot(8, ctx))).toEqual([0x49, 0xf7, 0xd0]);
  expect(emitted((ctx) => bitwiseNot(15, ctx))).toEqual([0x49, 0xf7, 0xd7]);
  expect(emitted((ctx) => bitwiseNot32(8, ctx))).toEqual([0x41, 0xf7, 0xd0, 0x4d, 0x63, 0xc0]);
  expect(emitted((ctx) => bitwiseNot32(15, ctx))).toEqual([0x41, 0xf7, 0xd7, 0x4d, 0x63, 0xff]);
});
