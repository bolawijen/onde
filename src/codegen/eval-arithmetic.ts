import {
  BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV, BIN_MOD, BIN_AND, BIN_OR, BIN_XOR, BIN_POW,
  BIN_SHL, BIN_SHR, BIN_USHR, CMP_LT, CMP_NE,
} from "./ops";
import type { BinOp } from "./ops";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { readIntern, readNumericConstant, readNameLocation } from "../name";
import type { CompilerContext } from "./context";
import type { Operand } from "./control-flow";
import {
  addImm, addReg, cmp, cvtsi2sd, cvttsd2si, divMod, floatBinary, imulImm, imulReg,
  jccFalse, jmp, movFloatImm, movImm, movQXmmFromReg, movReg, patchJump,
  leaScaleAdd, neg, popReg, pushReg, signExtend32To64, subImm, subReg,
} from "./control-flow";
import {
  bitwiseImm, bitwiseReg, bitwise32Imm, bitwise32Reg, bitwiseNot32,
  shiftLeftImm, shiftRightArithmeticImm, shiftLeft32Imm, shiftRight32ArithmeticImm,
  shiftRight32LogicalImm, shiftLeft32Cl, shiftRight32ArithmeticCl, shiftRight32LogicalCl,
  JS_SHIFT_COUNT_MASK,
} from "./bitwise";
import { astTextEquals, astNameId } from "./ast-text";
import { numericLiteralValue } from "../parser/ast";
import { constantNumber } from "./eval-constants";
import { evalSourceString } from "./tables";
import { needsRaxSave } from "./eval-analysis";
import { loadNameLocation } from "./local-storage";

const RAX = 0;
const R10 = 10;
const R11 = 11;
const XMM0 = 0;
const XMM1 = 1;
const XMM2 = 2;
const XMM3 = 3;
const UINT32_MODULUS = 4294967296;

type ExpressionEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

function loadDivisionOperand(
  dest: number, table: AstTable, right: number, ctx: CompilerContext,
  value: Operand | undefined, evaluate: ExpressionEvaluator,
): boolean {
  const scratch = dest === R10 ? R11 : R10;
  if (value && "reg" in value) {
    movReg(scratch, value.reg, ctx);
    return true;
  }
  if (value && "imm" in value) {
    movImm(scratch, value.imm, ctx);
    return true;
  }
  return evaluate(scratch, table, ctx, right);
}

function resolveArithmeticOperand(
  table: AstTable, right: number, dest: number, ctx: CompilerContext,
): Operand | undefined {
  const folded = constantNumber(table, right, ctx);
  if (folded !== undefined && Number.isSafeInteger(folded)) return { imm: folded };
  if (table.kinds[right] === SyntaxKind.NumericLiteral) {
    const value = numericLiteralValue(table, right);
    if (Number.isSafeInteger(value)) return { imm: value };
  }
  if (table.kinds[right] === SyntaxKind.Identifier) {
    const nameId = astNameId(table, right, ctx);
    const constant = readNumericConstant(nameId, ctx);
    if (constant !== undefined && Number.isSafeInteger(constant)) return { imm: constant };
    const location = readNameLocation(nameId, ctx);
    const scratch = dest === R10 ? R11 : R10;
    const reg = location?.kind === "global" && location.register !== undefined
      ? location.register
      : location ? (loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx), scratch) : undefined;
    if (reg !== undefined) return { reg };
  }
  return undefined;
}

function evaluateRightOperand(
  dest: number, table: AstTable, right: number, ctx: CompilerContext,
  value: Operand | undefined, evaluate: ExpressionEvaluator,
): boolean {
  const scratch = dest === R10 ? R11 : R10;
  const save = needsRaxSave(table, right) && (dest === RAX || dest === R10 || dest === R11);
  if (save) pushReg(dest, ctx);
  if (value && "imm" in value) movImm(scratch, value.imm, ctx);
  else if (!evaluate(scratch, table, ctx, right)) {
    if (save) popReg(dest, ctx);
    return false;
  }
  if (save) popReg(dest, ctx);
  return true;
}

function applyRegisterOperation(dest: number, op: BinOp, reg: number, ctx: CompilerContext): boolean {
  switch (op) {
    case BIN_ADD: addReg(dest, reg, ctx); return true;
    case BIN_SUB: subReg(dest, reg, ctx); return true;
    case BIN_MUL: imulReg(dest, reg, ctx); return true;
    case BIN_AND: bitwise32Reg(SyntaxKind.AmpersandToken, dest, reg, ctx); signExtend32To64(dest, ctx); return true;
    case BIN_OR: bitwise32Reg(SyntaxKind.BarToken, dest, reg, ctx); signExtend32To64(dest, ctx); return true;
    case BIN_XOR: bitwise32Reg(SyntaxKind.CaretToken, dest, reg, ctx); signExtend32To64(dest, ctx); return true;
  }
  return false;
}

/**
 * Apply JavaScript ToInt32 to a float64 bit-pattern held in a GPR.
 * Reducing by 2^32 before CVTTSD2SI keeps the conversion in range for every
 * representable finite Number; values whose spacing already exceeds 2^32
 * naturally reduce to zero. NaN and infinities also produce zero.
 */
export function float64ToInt32(dest: number, value: number, ctx: CompilerContext): boolean {
  const temporaries: number[] = [];
  for (const register of [RAX, R10, R11]) {
    if (register !== dest && register !== value) temporaries.push(register);
  }
  if (temporaries.length < 2) return false;
  const quotient = temporaries[0];
  const modulus = temporaries[1];

  movQXmmFromReg(XMM0, value, ctx);
  movFloatImm(modulus, UINT32_MODULUS, ctx);
  movQXmmFromReg(XMM1, modulus, ctx);
  floatBinary(SyntaxKind.SlashToken, XMM0, XMM1, ctx);
  cvttsd2si(quotient, XMM0, ctx);
  cvtsi2sd(XMM1, quotient, ctx);
  movQXmmFromReg(XMM2, modulus, ctx);
  floatBinary(SyntaxKind.AsteriskToken, XMM1, XMM2, ctx);
  movQXmmFromReg(XMM3, value, ctx);
  floatBinary(SyntaxKind.MinusToken, XMM3, XMM1, ctx);
  cvttsd2si(dest, XMM3, ctx);
  return true;
}

function applyImmediateOperation(dest: number, op: BinOp, imm: number, ctx: CompilerContext): boolean {
  switch (op) {
    case BIN_ADD: addImm(dest, imm, ctx); return true;
    case BIN_SUB: subImm(dest, imm, ctx); return true;
    case BIN_MUL: imulImm(dest, imm, ctx); return true;
    case BIN_AND: bitwise32Imm(SyntaxKind.AmpersandToken, dest, imm >>> 0, ctx); signExtend32To64(dest, ctx); return true;
    case BIN_OR: bitwise32Imm(SyntaxKind.BarToken, dest, imm >>> 0, ctx); signExtend32To64(dest, ctx); return true;
    case BIN_XOR: bitwise32Imm(SyntaxKind.CaretToken, dest, imm >>> 0, ctx); signExtend32To64(dest, ctx); return true;
  }
  return false;
}

function applyBitwiseOperation(
  dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext,
  value: Operand | undefined, evaluate: ExpressionEvaluator,
): boolean {
  if (value && "imm" in value) {
    const imm = value.imm >>> 0;
    if (op === BIN_AND && imm === 0) {
      movImm(dest, 0, ctx);
      return true;
    }
    if (op === BIN_OR && imm === 0xffffffff) {
      movImm(dest, -1, ctx);
      return true;
    }
    if ((op === BIN_OR || op === BIN_XOR) && imm === 0 ||
        op === BIN_AND && imm === 0xffffffff) {
      signExtend32To64(dest, ctx);
      return true;
    }
    if (op === BIN_XOR && imm === 0xffffffff) {
      bitwiseNot32(dest, ctx);
      return true;
    }
    return applyImmediateOperation(dest, op, imm, ctx);
  }
  if (value && "reg" in value) return applyRegisterOperation(dest, op, value.reg, ctx);
  if (!evaluateRightOperand(dest, table, right, ctx, value, evaluate)) return false;
  const scratch = dest === R10 ? R11 : R10;
  return applyRegisterOperation(dest, op, scratch, ctx);
}

export function constantShiftAmount(table: AstTable, right: number, ctx: CompilerContext): number | undefined {
  const kind = table.kinds[right];
  if (kind === SyntaxKind.NumericLiteral) {
    const numeric = numericLiteralValue(table, right);
    return Number.isFinite(numeric) ? Math.trunc(numeric) & JS_SHIFT_COUNT_MASK : 0;
  }
  if (kind === SyntaxKind.TrueKeyword) return 1;
  if (kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword) return 0;
  if (kind === SyntaxKind.Identifier) {
    if (astTextEquals(table, right, "undefined") || astTextEquals(table, right, "NaN") ||
        astTextEquals(table, right, "Infinity")) return 0;
  }
  const stringValue = evalSourceString(table, right, ctx);
  if (stringValue !== undefined) {
    const numeric = Number(stringValue);
    return Number.isFinite(numeric) ? Math.trunc(numeric) & JS_SHIFT_COUNT_MASK : 0;
  }
  const constant = constantNumber(table, right, ctx);
  if (constant === undefined) return undefined;
  return Number.isFinite(constant) ? Math.trunc(constant) & JS_SHIFT_COUNT_MASK : 0;
}

function applyShiftOperation(
  dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext,
  value: Operand | undefined, evaluate: ExpressionEvaluator,
): boolean {
  // The x86 variable-shift encoding consumes CL. Keep the program's RCX
  // value intact around that instruction; RCX cannot itself be the result.
  if (dest === 1) return false;
  if (value && "imm" in value) {
    const amount = value.imm & JS_SHIFT_COUNT_MASK;
    if (op === BIN_SHL) shiftLeft32Imm(dest, amount, ctx);
    else if (op === BIN_SHR) shiftRight32ArithmeticImm(dest, amount, ctx);
    else shiftRight32LogicalImm(dest, amount, ctx);
  } else {
    const scratch = dest === R10 ? R11 : R10;
    if (value && "reg" in value) movReg(scratch, value.reg, ctx);
    else if (!evaluate(scratch, table, ctx, right)) return false;
    pushReg(1, ctx);
    movReg(1, scratch, ctx);
    if (op === BIN_SHL) shiftLeft32Cl(dest, ctx);
    else if (op === BIN_SHR) shiftRight32ArithmeticCl(dest, ctx);
    else shiftRight32LogicalCl(dest, ctx);
    popReg(1, ctx);
  }
  // << and >> produce signed Int32 values; >>> produces Uint32.
  if (op !== BIN_USHR) signExtend32To64(dest, ctx);
  return true;
}

/** Apply a bitwise operator to an already materialized Int32 right operand. */
export function applyBitwiseRegisterOperation(
  dest: number, op: BinOp, rightRegister: number, ctx: CompilerContext,
): boolean {
  if (op !== BIN_AND && op !== BIN_OR && op !== BIN_XOR) return false;
  return applyRegisterOperation(dest, op, rightRegister, ctx);
}

export function applyBinaryOperation(
  dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext,
  evaluate: ExpressionEvaluator,
): boolean {
  const value = resolveArithmeticOperand(table, right, dest, ctx);
  if (op === BIN_SHL || op === BIN_SHR || op === BIN_USHR) {
    const amount = constantShiftAmount(table, right, ctx);
    if (amount !== undefined)
      return applyShiftOperation(dest, op, table, right, ctx, { imm: amount }, evaluate);
    return applyShiftOperation(dest, op, table, right, ctx, value, evaluate);
  }
  if (op === BIN_AND || op === BIN_OR || op === BIN_XOR)
    return applyBitwiseOperation(dest, op, table, right, ctx, value, evaluate);
  if (op === BIN_POW) {
    // Integer exponentiation by repeated multiplication. Keep the exponent in
    // the non-aliasing scratch register and preserve RAX, which is the
    // accumulator; this is the integer fast path until floating pow lowering
    // is available.
    if (dest === RAX) return false;
    const exponent = dest === R10 ? R11 : R10;
    if (value && "imm" in value) {
      if (!Number.isSafeInteger(value.imm) || value.imm < 0) return false;
      movImm(exponent, value.imm, ctx);
    } else if (value && "reg" in value) {
      if (value.reg === exponent) { /* already in scratch */ }
      else movReg(exponent, value.reg, ctx);
    } else if (!evaluate(exponent, table, ctx, right)) return false;
    pushReg(RAX, ctx);
    movImm(RAX, 1, ctx);
    const loop = ctx.instructs.length;
    cmp({ reg: exponent }, { imm: 0 }, ctx);
    const done = jccFalse(CMP_NE, ctx);
    imulReg(RAX, dest, ctx);
    subImm(exponent, 1, ctx);
    const repeat = jmp(ctx);
    patchJump(repeat, loop, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    movReg(dest, RAX, ctx);
    popReg(RAX, ctx);
    return true;
  }
  if (value && "imm" in value) {
    if ((op === BIN_ADD || op === BIN_SUB) && value.imm === 0) return true;
    if (op === BIN_MUL && value.imm === 0) {
      movImm(dest, 0, ctx);
      return true;
    }
    if (op === BIN_MUL && value.imm === -1) {
      neg(dest, ctx);
      return true;
    }
    if (op === BIN_MUL && (value.imm === 3 || value.imm === 5 || value.imm === 9)) {
      leaScaleAdd(dest, (value.imm - 1) as 2 | 4 | 8, ctx);
      return true;
    }
    if (op === BIN_MUL) {
      const multiplier = Math.abs(value.imm);

      // Prefer one IMUL-immediate over a longer shift/add signed-digit sequence.
      // Powers of two and 3/5/9 are handled by their dedicated fast paths.
      if (value.imm >= -0x80000000 && value.imm <= 0x7fffffff &&
          !Number.isInteger(Math.log2(multiplier))) {
        imulImm(dest, value.imm, ctx);
        return true;
      }

      // Signed-digit lowering remains useful when the multiplier does not fit imm32.
      let directShift = 2;
      while (directShift <= 53 && multiplier !== 2 ** directShift - 1 && multiplier !== 2 ** directShift + 1) {
        directShift++;
      }
      if (directShift <= 53) {
        const scratch = dest === R10 ? R11 : R10;
        movReg(scratch, dest, ctx);
        shiftLeftImm(scratch, directShift, ctx);
        if (multiplier === 2 ** directShift + 1) addReg(scratch, dest, ctx);
        else subReg(scratch, dest, ctx);
        movReg(dest, scratch, ctx);
        if (value.imm < 0) neg(dest, ctx);
        return true;
      }

      // Non-power-of-two wide constants that are not signed-digit forms
      // must be materialized in full. IMUL imm32 would truncate them.
      if (Number.isSafeInteger(value.imm) && !Number.isInteger(Math.log2(multiplier))) {
        const scratch = dest === R10 ? R11 : R10;
        movImm(scratch, value.imm, ctx);
        imulReg(dest, scratch, ctx);
        return true;
      }
    }
    if (op === BIN_MUL && value.imm > 1 && value.imm <= Number.MAX_SAFE_INTEGER &&
        Number.isInteger(Math.log2(value.imm)) && 2 ** Math.log2(value.imm) === value.imm) {
      const shift = Math.log2(value.imm);
      if (shift >= 1) {
        shiftLeftImm(dest, shift, ctx);
        return true;
      }
    }
    if (op === BIN_MUL && value.imm < -1 && value.imm >= -Number.MAX_SAFE_INTEGER &&
        Number.isInteger(Math.log2(-value.imm)) && 2 ** Math.log2(-value.imm) === -value.imm) {
      shiftLeftImm(dest, Math.log2(-value.imm), ctx);
      neg(dest, ctx);
      return true;
    }
    if (op === BIN_DIV && value.imm === -1) {
      neg(dest, ctx);
      return true;
    }
    if (op === BIN_DIV && Math.abs(value.imm) > 1 && Math.abs(value.imm) <= 0x40000000 &&
        Number.isInteger(Math.log2(Math.abs(value.imm)))) {
      const divisorMagnitude = Math.abs(value.imm);
      const shift = Math.log2(divisorMagnitude);
      const scratch = dest === R10 ? R11 : R10;
      movReg(scratch, dest, ctx);
      shiftRightArithmeticImm(scratch, 63, ctx);
      bitwiseImm(SyntaxKind.AmpersandToken, scratch, divisorMagnitude - 1, ctx);
      addReg(dest, scratch, ctx);
      shiftRightArithmeticImm(dest, shift, ctx);
      if (value.imm < 0) neg(dest, ctx);
      return true;
    }
    if ((op === BIN_MUL || op === BIN_DIV) && value.imm === 1) return true;
    if (op === BIN_MOD && (value.imm === 1 || value.imm === -1)) {
      movImm(dest, 0, ctx);
      return true;
    }
    if (op === BIN_MOD && Math.abs(value.imm) > 1 && Math.abs(value.imm) <= 0x40000000 &&
        Number.isInteger(Math.log2(Math.abs(value.imm)))) {
      const divisorMagnitude = Math.abs(value.imm);
      const scratch = dest === R10 ? R11 : R10;
      movReg(scratch, dest, ctx);
      bitwiseImm(SyntaxKind.AmpersandToken, scratch, divisorMagnitude - 1, ctx);
      cmp({ reg: dest }, { imm: 0 }, ctx);
      const nonNegative = jccFalse(CMP_LT, ctx);
      cmp({ reg: scratch }, { imm: 0 }, ctx);
      const zeroRemainder = jccFalse(CMP_NE, ctx);
      subImm(scratch, divisorMagnitude, ctx);
      const end = ctx.instructs.length;
      patchJump(nonNegative, end, ctx);
      patchJump(zeroRemainder, end, ctx);
      movReg(dest, scratch, ctx);
      return true;
    }
  }
  const scratch = dest === R10 ? R11 : R10;
  if (op === BIN_DIV || op === BIN_MOD) {
    if (!loadDivisionOperand(dest, table, right, ctx, value, evaluate)) return false;
    divMod(dest, dest, scratch, op === BIN_MOD, ctx);
    return true;
  }
  if (value && "reg" in value) return applyRegisterOperation(dest, op, value.reg, ctx);
  if (value && "imm" in value && value.imm >= -0x80000000 && value.imm <= 0x7fffffff)
    return applyImmediateOperation(dest, op, value.imm, ctx);
  if (!evaluateRightOperand(dest, table, right, ctx, value, evaluate)) return false;
  return applyRegisterOperation(dest, op, scratch, ctx);
}
