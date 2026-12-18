import type { CompilerContext } from "./context";
import { SyntaxKind } from "../parser/syntax";

export const JS_SHIFT_COUNT_MASK = 0b1_1111;

export type BitwiseOp =
  | typeof SyntaxKind.AmpersandToken
  | typeof SyntaxKind.BarToken
  | typeof SyntaxKind.CaretToken
  | 38 | 94 | 124;

/** Accept both parser token kinds and the legacy ASCII operator codes. */
function normalizeBitwiseOp(op: BitwiseOp): typeof SyntaxKind.AmpersandToken |
    typeof SyntaxKind.BarToken | typeof SyntaxKind.CaretToken {
  if (op === 38) return SyntaxKind.AmpersandToken;
  if (op === 124) return SyntaxKind.BarToken;
  if (op === 94) return SyntaxKind.CaretToken;
  if (op === SyntaxKind.AmpersandToken || op === SyntaxKind.BarToken ||
      op === SyntaxKind.CaretToken) return op;
  throw new RangeError(`unknown bitwise operator: ${op}`);
}

function bitwiseOpcode(op: BitwiseOp): number {
  const token = normalizeBitwiseOp(op);
  if (token === SyntaxKind.AmpersandToken) return 0x21;
  if (token === SyntaxKind.BarToken) return 0x09;
  return 0x31;
}

function bitwiseExtension(op: BitwiseOp): number {
  const token = normalizeBitwiseOp(op);
  if (token === SyntaxKind.AmpersandToken) return 4;
  if (token === SyntaxKind.BarToken) return 1;
  return 6;
}

function rex(w: boolean, r: boolean, b: boolean): number {
  return 0x40 | (w ? 8 : 0) | (r ? 4 : 0) | (b ? 1 : 0);
}

function pushRex(ctx: CompilerContext, w: boolean, r: boolean, b: boolean): void {
  if (w || r || b) ctx.instructs.push(rex(w, r, b));
}

function modrmRR(dest: number, src: number): number {
  return 0xc0 | ((src & 7) << 3) | (dest & 7);
}

function assertRegister(reg: number): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15)
    throw new RangeError(`invalid bitwise register: ${reg}`);
}

export function bitwise32Reg(op: BitwiseOp, dest: number, src: number, ctx: CompilerContext): void {
  assertRegister(dest);
  assertRegister(src);
  pushRex(ctx, false, src >= 8, dest >= 8);
  ctx.instructs.push(bitwiseOpcode(op), modrmRR(dest, src));
}

export function bitwise32Imm(op: BitwiseOp, reg: number, imm: number, ctx: CompilerContext): void {
  assertRegister(reg);
  if (!Number.isSafeInteger(imm) || imm < 0 || imm > 0xffffffff)
    throw new RangeError("invalid 32-bit bitwise immediate");
  const extension = bitwiseExtension(op);
  pushRex(ctx, false, false, reg >= 8);
  ctx.instructs.push(
    0x81, 0xc0 | (extension << 3) | (reg & 7),
    imm & 0xff, (imm >>> 8) & 0xff, (imm >>> 16) & 0xff, (imm >>> 24) & 0xff,
  );
}

export function bitwiseImm(op: BitwiseOp, reg: number, imm: number, ctx: CompilerContext): void {
  assertRegister(reg);
  if (!Number.isInteger(imm) || imm < -0x80000000 || imm > 0x7fffffff)
    throw new RangeError("bitwise immediate must fit signed 32 bits");
  const extension = bitwiseExtension(op);
  if (imm >= -128 && imm <= 127) {
    pushRex(ctx, true, false, reg >= 8);
    ctx.instructs.push(0x83, 0xc0 | (extension << 3) | (reg & 7), imm & 0xff);
    return;
  }
  pushRex(ctx, true, false, reg >= 8);
  ctx.instructs.push(
    0x81, 0xc0 | (extension << 3) | (reg & 7),
    imm & 0xff, (imm >> 8) & 0xff, (imm >> 16) & 0xff, (imm >> 24) & 0xff,
  );
}

export function bitwiseReg(op: BitwiseOp, dest: number, src: number, ctx: CompilerContext): void {
  assertRegister(dest);
  assertRegister(src);
  pushRex(ctx, true, src >= 8, dest >= 8);
  ctx.instructs.push(bitwiseOpcode(op), modrmRR(dest, src));
}

export function shiftLeftImm(reg: number, amount: number, ctx: CompilerContext): void {
  assertRegister(reg);
  if (!Number.isInteger(amount) || amount < 1 || amount > 63)
    throw new RangeError(`invalid 64-bit shift amount: ${amount}`);
  pushRex(ctx, true, false, reg >= 8);
  ctx.instructs.push(0xc1, 0xe0 | (reg & 7), amount);
}

export function shiftRightArithmeticImm(reg: number, amount: number, ctx: CompilerContext): void {
  assertRegister(reg);
  if (!Number.isInteger(amount) || amount < 1 || amount > 63)
    throw new RangeError(`invalid 64-bit arithmetic shift amount: ${amount}`);
  pushRex(ctx, true, false, reg >= 8);
  ctx.instructs.push(0xc1, 0xf8 | (reg & 7), amount);
}

function shift32Immediate(reg: number, extension: number, amount: number, ctx: CompilerContext): void {
  assertRegister(reg);
  if (!Number.isInteger(amount) || amount < 0 || amount > JS_SHIFT_COUNT_MASK)
    throw new RangeError("invalid 32-bit shift operand");
  if (amount === 0) return;
  pushRex(ctx, false, false, reg >= 8);
  ctx.instructs.push(0xc1, 0xc0 | (extension << 3) | (reg & 7), amount);
}

function shift32ByCl(reg: number, extension: number, ctx: CompilerContext): void {
  assertRegister(reg);
  pushRex(ctx, false, false, reg >= 8);
  ctx.instructs.push(0xd3, 0xc0 | (extension << 3) | (reg & 7));
}

export function shiftLeft32Imm(reg: number, amount: number, ctx: CompilerContext): void {
  shift32Immediate(reg, 4, amount, ctx);
}
export function shiftRight32ArithmeticImm(reg: number, amount: number, ctx: CompilerContext): void {
  shift32Immediate(reg, 7, amount, ctx);
}
export function shiftRight32LogicalImm(reg: number, amount: number, ctx: CompilerContext): void {
  shift32Immediate(reg, 5, amount, ctx);
}
export function shiftLeft32Cl(reg: number, ctx: CompilerContext): void { shift32ByCl(reg, 4, ctx); }
export function shiftRight32ArithmeticCl(reg: number, ctx: CompilerContext): void { shift32ByCl(reg, 7, ctx); }
export function shiftRight32LogicalCl(reg: number, ctx: CompilerContext): void { shift32ByCl(reg, 5, ctx); }

export function bitwiseNot(reg: number, ctx: CompilerContext): void {
  assertRegister(reg);
  pushRex(ctx, true, false, reg >= 8);
  ctx.instructs.push(0xf7, 0xd0 | (reg & 7));
}

export function bitwiseNot32(reg: number, ctx: CompilerContext): void {
  assertRegister(reg);
  pushRex(ctx, false, false, reg >= 8);
  ctx.instructs.push(0xf7, 0xd0 | (reg & 7));
  pushRex(ctx, true, reg >= 8, reg >= 8);
  ctx.instructs.push(0x63, 0xc0 | ((reg & 7) << 3) | (reg & 7));
}

/** JavaScript Number bitwise operators coerce operands with ToInt32. */
export function bitwiseConstant32(
  op: BitwiseOp,
  left: number,
  right: number,
): number {
  const a = left | 0;
  const b = right | 0;
  if (op === SyntaxKind.AmpersandToken) return a & b;
  if (op === SyntaxKind.BarToken) return a | b;
  return a ^ b;
}

/** JavaScript unary bitwise NOT also applies ToInt32 first. */
export function bitwiseNotConstant32(value: number): number {
  return ~(value | 0);
}
