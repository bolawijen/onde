import { expect, test } from "bun:test";
import createContext from "../../../src/node_modules/compiler/context";
import { leaScaleAdd } from "../../../src/node_modules/compiler/control-flow";

function encode(reg: number, scale: 2 | 4 | 8): number[] {
  const ctx = createContext();
  leaScaleAdd(reg, scale, ctx);
  return Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
}

test("scaled LEA sets REX.X and REX.B for r8-r15 base/index", () => {
  expect(encode(8, 4)).toEqual([0x4f, 0x8d, 0x04, 0x80]);
  expect(encode(12, 4)).toEqual([0x4f, 0x8d, 0x24, 0xa4]);
});

test("scaled LEA emits a zero displacement for rbp/r13 SIB bases", () => {
  expect(encode(5, 8)).toEqual([0x48, 0x8d, 0x6c, 0xed, 0x00]);
  expect(encode(13, 8)).toEqual([0x4f, 0x8d, 0x6c, 0xed, 0x00]);
});

test("scaled LEA rejects rsp as the SIB index", () => {
  expect(() => encode(4, 2)).toThrow("stack pointer cannot be used as an index");
});

test("scaled LEA rejects registers outside the x86-64 general-purpose register file", () => {
  expect(() => encode(-1, 2)).toThrow("scaled LEA register must be in the range rax-r15");
  expect(() => encode(16, 2)).toThrow("scaled LEA register must be in the range rax-r15");
});

test("scaled LEA rejects unsupported scale factors", () => {
  expect(() => encode(8, 3 as 2)).toThrow("scaled LEA scale must be 2, 4, or 8");
});
