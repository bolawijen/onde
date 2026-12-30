import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { cmpRegImm, cmpRegReg, setCondition } from "../../../node_modules/codegen/control-flow";

test("register comparisons encode both extended registers", () => {
  const ctx = createContext();
  cmpRegReg(10, 11, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x4d, 0x39, 0xda]);
});

test("register comparisons include REX.W for low registers", () => {
  const ctx = createContext();
  cmpRegReg(0, 1, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x48, 0x39, 0xc8]);
});

test("immediate comparisons use the compact signed-byte encoding", () => {
  const ctx = createContext();
  cmpRegImm(10, 0, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x49, 0x83, 0xfa, 0x00]);
});

test("immediate comparisons encode signed 32-bit values", () => {
  const ctx = createContext();
  cmpRegImm(0, 0x1234, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x48, 0x81, 0xf8, 0x34, 0x12, 0x00, 0x00]);
});

test("comparison emitters validate registers and immediate range", () => {
  expect(() => cmpRegReg(-1, 0, createContext())).toThrow(RangeError);
  expect(() => cmpRegReg(0, 16, createContext())).toThrow(RangeError);
  expect(() => cmpRegImm(16, 0, createContext())).toThrow(RangeError);
  expect(() => cmpRegImm(0, 0x1_0000_0000, createContext())).toThrow(RangeError);
});

test("mixed register comparisons keep REX.R and REX.B in operand order", () => {
  const ctx = createContext();
  cmpRegReg(0, 10, ctx);
  cmpRegReg(10, 0, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x4c, 0x39, 0xd0, 0x49, 0x39, 0xc2]);
});

test("immediate comparisons switch width at signed byte boundaries", () => {
  const ctx = createContext();
  cmpRegImm(0, -129, ctx);
  cmpRegImm(0, -128, ctx);
  cmpRegImm(0, 127, ctx);
  cmpRegImm(0, 128, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual([
    0x48, 0x81, 0xf8, 0x7f, 0xff, 0xff, 0xff,
    0x48, 0x83, 0xf8, 0x80,
    0x48, 0x83, 0xf8, 0x7f,
    0x48, 0x81, 0xf8, 0x80, 0x00, 0x00, 0x00,
  ]);
});

test("comparison immediates cannot silently truncate outside signed 32 bits", () => {
  const ctx = createContext();
  cmpRegImm(15, -0x80000000, ctx);
  cmpRegImm(15, 0x7fffffff, ctx);
  expect(() => cmpRegImm(15, -0x80000001, ctx)).toThrow(RangeError);
  expect(() => cmpRegImm(15, 0x80000000, ctx)).toThrow(RangeError);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual([
    0x49, 0x81, 0xff, 0x00, 0x00, 0x00, 0x80,
    0x49, 0x81, 0xff, 0xff, 0xff, 0xff, 0x7f,
  ]);
});

test("SETcc selects the low byte and MOVZX clears stale bits in the result", () => {
  const ctx = createContext();
  setCondition(0, 0x85, ctx); // sete al
  setCondition(6, 0x8d, ctx); // setl sil, never dh
  setCondition(10, 0x8e, ctx); // setg r10b
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual([
    0x0f, 0x94, 0xc0, 0x0f, 0xb6, 0xc0,
    0x40, 0x0f, 0x9c, 0xc6, 0x40, 0x0f, 0xb6, 0xf6,
    0x41, 0x0f, 0x9f, 0xc2, 0x45, 0x0f, 0xb6, 0xd2,
  ]);
});

test("invalid condition operands emit no partial instruction", () => {
  const ctx = createContext();
  expect(() => setCondition(16, 0x84, ctx)).toThrow(RangeError);
  expect(() => setCondition(0, 0x90, ctx)).toThrow(RangeError);
  expect(ctx.instructs.length).toBe(0);
});
