import { expect, test } from "bun:test";
import createContext from "../../../src/codegen/context";
import { leaScaleAdd } from "../../../src/codegen/control-flow";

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
