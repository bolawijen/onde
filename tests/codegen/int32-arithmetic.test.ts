import { expect, test } from "bun:test";
import createContext from "../../node_modules/codegen/context";
import {
  addImmediate32, addRegister32, multiplyImmediate32,
} from "../../node_modules/codegen/int32-arithmetic";

function encode(emit: (ctx: ReturnType<typeof createContext>) => void): number[] {
  const ctx = createContext();
  emit(ctx);
  return Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
}

test("Int32 multiply immediates use identity, negation, and shift forms", () => {
  expect(encode(ctx => multiplyImmediate32(0, 0, ctx))).toEqual([0x31, 0xc0]);
  expect(encode(ctx => multiplyImmediate32(9, 0, ctx))).toEqual([0x45, 0x31, 0xc9]);
  expect(encode(ctx => multiplyImmediate32(0, 1, ctx))).toEqual([]);
  expect(encode(ctx => multiplyImmediate32(0, -1, ctx))).toEqual([0xf7, 0xd8]);
  expect(encode(ctx => multiplyImmediate32(9, 8, ctx))).toEqual([0x41, 0xc1, 0xe1, 0x03]);
});

test("Int32 multiply keeps compact immediate encoding for other multipliers", () => {
  expect(encode(ctx => multiplyImmediate32(8, 31, ctx))).toEqual([0x45, 0x6b, 0xc0, 0x1f]);
  expect(encode(ctx => multiplyImmediate32(0, 300, ctx)))
    .toEqual([0x69, 0xc0, 0x2c, 0x01, 0x00, 0x00]);
});

test("Int32 add immediates omit zero and preserve extended registers", () => {
  expect(encode(ctx => addImmediate32(0, 0, ctx))).toEqual([]);
  expect(encode(ctx => addImmediate32(8, 42, ctx))).toEqual([0x41, 0x83, 0xc0, 0x2a]);
  expect(encode(ctx => addImmediate32(9, 300, ctx)))
    .toEqual([0x41, 0x81, 0xc1, 0x2c, 0x01, 0x00, 0x00]);
});

test("Int32 register add preserves both extended register bits", () => {
  expect(encode(ctx => addRegister32(8, 9, ctx))).toEqual([0x45, 0x01, 0xc8]);
});

test("Int32 arithmetic emitters reject invalid operands", () => {
  expect(() => encode(ctx => multiplyImmediate32(16, 2, ctx))).toThrow(RangeError);
  expect(() => encode(ctx => multiplyImmediate32(0, 0x80000000, ctx))).toThrow(RangeError);
  expect(() => encode(ctx => addImmediate32(-1, 2, ctx))).toThrow(RangeError);
  expect(() => encode(ctx => addRegister32(0, 16, ctx))).toThrow(RangeError);
});
