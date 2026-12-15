import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "../codegen/context";
import { ARG_FLOAT_REGISTER, ARG_NUMBER, ARG_REGISTER, readArgCount, readArgKind, readArgNumber, readArgValue } from "../codegen/args";
import { cmpJccFalse, cvtsi2sd, jmp, maxSd, minSd, movFloatImm, movQRegFromXmm, movQXmmFromReg, ucomisd, patchJump } from "../codegen/control-flow";
import { plugin } from "../plugin";
import { floatValue } from "../codegen/arith";
import { isNameVarRegister } from "../name";

const REG_RAX = 0;
const REG_R10 = 10;
const XMM0 = 0;
const XMM1 = 1;
const MAX_ARGS = 64;

function loadNumber(list: number, index: number, xmm: number, ctx: CompilerContext): void {
  if (readArgKind(list, index, ctx) === ARG_NUMBER) {
    const value = readArgNumber(list, index, ctx);
    if (value === undefined) throw new TypeError(`Math.max argument ${index} must be a number`);
    movFloatImm(REG_R10, value, ctx);
    movQXmmFromReg(xmm, REG_R10, ctx);
    return;
  }

  const reg = readArgKind(list, index, ctx) === ARG_REGISTER || readArgKind(list, index, ctx) === ARG_FLOAT_REGISTER
    ? readArgValue(list, index, ctx) : undefined;
  if (reg === undefined || !isNameVarRegister(reg))
    throw new TypeError(`Math.max argument ${index} must be a number or numeric variable`);
  if (readArgKind(list, index, ctx) === ARG_FLOAT_REGISTER) movQXmmFromReg(xmm, reg, ctx);
  else cvtsi2sd(xmm, reg, ctx);
}

function normalizeMaxPositiveZero(ctx: CompilerContext): void {
  // JS Math.max chooses +0 when its result compares equal to zero.
  ctx.instructs.push(0x0f, 0x57, 0xc9); // xorps xmm1, xmm1
  ucomisd(XMM0, XMM1, ctx);
  ctx.instructs.push(0x0f, 0x85, 0, 0, 0, 0); // jne past sign normalization
  const nonzeroOperand = ctx.instructs.length - 4;
  movQRegFromXmm(REG_R10, XMM0, ctx);
  ctx.instructs.push(0x49, 0x0f, 0xba, 0xf2, 0x3f); // btr r10, 63
  movQXmmFromReg(XMM0, REG_R10, ctx);
  patchJump(nonzeroOperand, ctx.instructs.length, ctx);
}

function emitMaxNaNHandler(unordered: number[], ctx: CompilerContext): void {
  const done = jmp(ctx);
  for (const operand of unordered) patchJump(operand, ctx.instructs.length, ctx);
  movFloatImm(REG_R10, Number.NaN, ctx);
  movQXmmFromReg(XMM0, REG_R10, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

// Scalar binary64 Math.max. Values cross the compiler's GPR value slots as
// IEEE-754 bits and the actual maximum is computed by SSE2 instructions.
export function max(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) === undefined) throw new TypeError("Math.max received an invalid argument list");
  if (readArgCount(args, ctx) === 0) {
    movFloatImm(REG_RAX, Number.NEGATIVE_INFINITY, ctx);
    return REG_RAX;
  }
  if ((readArgCount(args, ctx) as number) > MAX_ARGS) throw new RangeError(`Math.max supports at most ${MAX_ARGS} arguments`);

  loadNumber(args, 0, XMM0, ctx);
  const unordered: number[] = [];
  for (let i = 1; i < (readArgCount(args, ctx) as number); i++) {
    loadNumber(args, i, XMM1, ctx);
    ucomisd(XMM0, XMM1, ctx);
    ctx.instructs.push(0x0f, 0x8a, 0, 0, 0, 0); // jp NaN handler
    unordered.push(ctx.instructs.length - 4);
    maxSd(XMM0, XMM1, ctx);
  }

  normalizeMaxPositiveZero(ctx);
  emitMaxNaNHandler(unordered, ctx);

  movQRegFromXmm(REG_RAX, XMM0, ctx);
  return REG_RAX;
}

// AST call path keeps runtime expressions executable rather than reducing
// them to compile-time argument metadata. Every value is evaluated into RAX
// as binary64 bits, then folded through the same SSE2 max sequence.
// JS Math.min selects -0 when either equal-zero operand is negative.
function normalizeMinNegativeZero(ctx: CompilerContext): void {
  ctx.instructs.push(0x0f, 0x57, 0xc9); // xorps xmm1, xmm1
  ucomisd(XMM0, XMM1, ctx);
  ctx.instructs.push(0x0f, 0x85, 0, 0, 0, 0); // jne past sign normalization
  const nonzeroOperand = ctx.instructs.length - 4;
  movQRegFromXmm(REG_R10, XMM0, ctx);
  ctx.instructs.push(0x49, 0x0f, 0xba, 0xea, 0x3f); // bts r10, 63
  movQXmmFromReg(XMM0, REG_R10, ctx);
  patchJump(nonzeroOperand, ctx.instructs.length, ctx);
}

export function min(args: number, ctx: CompilerContext): number {
  const count = readArgCount(args, ctx);
  if (count === undefined) throw new TypeError("Math.min received an invalid argument list");
  if (count === 0) {
    movFloatImm(REG_RAX, Number.POSITIVE_INFINITY, ctx);
    return REG_RAX;
  }
  if (count > MAX_ARGS) throw new RangeError(`Math.min supports at most ${MAX_ARGS} arguments`);
  loadNumber(args, 0, XMM0, ctx);
  const unordered: number[] = [];
  for (let i = 1; i < count; i++) {
    loadNumber(args, i, XMM1, ctx);
    ucomisd(XMM0, XMM1, ctx);
    ctx.instructs.push(0x0f, 0x8a, 0, 0, 0, 0); // jp NaN handler
    unordered.push(ctx.instructs.length - 4);
    minSd(XMM0, XMM1, ctx);
  }
  normalizeMinNegativeZero(ctx);
  emitMaxNaNHandler(unordered, ctx);
  movQRegFromXmm(REG_RAX, XMM0, ctx);
  return REG_RAX;
}

export function minExpressions(
  args: readonly ts.Expression[],
  ctx: CompilerContext,
  expr: (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean,
  lowerCall: (call: ts.CallExpression, ctx: CompilerContext, expr: (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean) => number | undefined,
): number | undefined {
  if (args.length === 0) {
    movFloatImm(REG_RAX, Number.POSITIVE_INFINITY, ctx);
    return REG_RAX;
  }
  if (args.length > MAX_ARGS) throw new RangeError(`Math.min supports at most ${MAX_ARGS} arguments`);
  const unordered: number[] = [];
  for (let i = 0; i < args.length; i++) {
    if (!floatValue(args[i], ctx, expr, lowerCall)) return undefined;
    if (i === 0) {
      movQXmmFromReg(XMM0, REG_RAX, ctx);
      continue;
    }
    movQXmmFromReg(XMM1, REG_RAX, ctx);
    ucomisd(XMM0, XMM1, ctx);
    ctx.instructs.push(0x0f, 0x8a, 0, 0, 0, 0); // jp NaN handler
    unordered.push(ctx.instructs.length - 4);
    minSd(XMM0, XMM1, ctx);
  }
  normalizeMinNegativeZero(ctx);
  emitMaxNaNHandler(unordered, ctx);
  movQRegFromXmm(REG_RAX, XMM0, ctx);
  return REG_RAX;
}

export function maxExpressions(
  args: readonly ts.Expression[],
  ctx: CompilerContext,
  expr: (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean,
  lowerCall: (call: ts.CallExpression, ctx: CompilerContext, expr: (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean) => number | undefined,
): number | undefined {
  if (args.length === 0) {
    movFloatImm(REG_RAX, Number.NEGATIVE_INFINITY, ctx);
    return REG_RAX;
  }
  if (args.length > MAX_ARGS) throw new RangeError(`Math.max supports at most ${MAX_ARGS} arguments`);
  const unordered: number[] = [];
  for (let i = 0; i < args.length; i++) {
    if (!floatValue(args[i], ctx, expr, lowerCall)) return undefined;
    if (i === 0) {
      movQXmmFromReg(XMM0, REG_RAX, ctx);
      continue;
    }
    movQXmmFromReg(XMM1, REG_RAX, ctx);
    ucomisd(XMM0, XMM1, ctx);
    ctx.instructs.push(0x0f, 0x8a, 0, 0, 0, 0); // jp NaN handler
    unordered.push(ctx.instructs.length - 4);
    maxSd(XMM0, XMM1, ctx);
  }

  normalizeMaxPositiveZero(ctx);
  emitMaxNaNHandler(unordered, ctx);
  movQRegFromXmm(REG_RAX, XMM0, ctx);
  return REG_RAX;
}

plugin({
  name: "math",
  setup(build) {
    build.module("Math", "object", { max, min });
  },
});
