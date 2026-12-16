import { BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV, BIN_MOD, BIN_AND, BIN_OR, BIN_XOR, CMP_LT, CMP_NE } from "./ops";
import type { BinOp } from "./ops";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { readIntern, readNumericConstant, readNameLocation } from "../name";
import type { CompilerContext } from "./context";
import type { Operand } from "./control-flow";
import {
  addImm, addReg, bitwiseImm, bitwiseReg, cmp, divMod, imulImm, imulReg, jccFalse, movImm, movReg, patchJump,
  bitwiseNot, leaScaleAdd, neg, popReg, pushReg, shiftLeftImm, shiftRightArithmeticImm, subImm, subReg,
} from "./control-flow";
import { astText } from "./ast-text";
import { constantNumber } from "./eval-constants";
import { needsRaxSave } from "./eval-analysis";
import { loadNameLocation } from "./local-storage";

const RAX = 0;
const R10 = 10;
const R11 = 11;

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
    const value = Number(astText(table, right).replace(/_/g, ""));
    if (Number.isSafeInteger(value)) return { imm: value };
  }
  if (table.kinds[right] === SyntaxKind.Identifier) {
    const nameId = readIntern(astText(table, right), ctx);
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
    case BIN_AND: bitwiseReg("and", dest, reg, ctx); return true;
    case BIN_OR: bitwiseReg("or", dest, reg, ctx); return true;
    case BIN_XOR: bitwiseReg("xor", dest, reg, ctx); return true;
  }
  return false;
}

function applyImmediateOperation(dest: number, op: BinOp, imm: number, ctx: CompilerContext): boolean {
  switch (op) {
    case BIN_ADD: addImm(dest, imm, ctx); return true;
    case BIN_SUB: subImm(dest, imm, ctx); return true;
    case BIN_MUL: imulImm(dest, imm, ctx); return true;
    case BIN_AND: bitwiseImm("and", dest, imm, ctx); return true;
    case BIN_OR: bitwiseImm("or", dest, imm, ctx); return true;
    case BIN_XOR: bitwiseImm("xor", dest, imm, ctx); return true;
  }
  return false;
}

export function applyBinaryOperation(
  dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext,
  evaluate: ExpressionEvaluator,
): boolean {
  const value = resolveArithmeticOperand(table, right, dest, ctx);
  if (value && "imm" in value) {
    if ((op === BIN_ADD || op === BIN_SUB || op === BIN_OR || op === BIN_XOR) && value.imm === 0) return true;
    if (op === BIN_AND && (value.imm === 0 || value.imm === -1)) {
      if (value.imm === 0) movImm(dest, 0, ctx);
      return true;
    }
    if (op === BIN_OR && value.imm === -1) {
      movImm(dest, -1, ctx);
      return true;
    }
    if (op === BIN_XOR && value.imm === -1) {
      bitwiseNot(dest, ctx);
      return true;
    }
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

      // Select the shortest known lowering before attempting factor chains.
      // Direct signed-digit forms need one shift, one add/sub, and a register move.
      let directShift = 2;
      while (directShift <= 30 && multiplier !== 2 ** directShift - 1 && multiplier !== 2 ** directShift + 1) {
        directShift++;
      }
      if (directShift <= 30) {
        const scratch = dest === R10 ? R11 : R10;
        movReg(scratch, dest, ctx);
        shiftLeftImm(scratch, directShift, ctx);
        if (multiplier === 2 ** directShift + 1) addReg(scratch, dest, ctx);
        else subReg(scratch, dest, ctx);
        movReg(dest, scratch, ctx);
        if (value.imm < 0) neg(dest, ctx);
        return true;
      }

      let remaining = multiplier;
      const scales: (2 | 4 | 8)[] = [];
      let sevens = 0;
      let elevens = 0;
      let thirteens = 0;
      let seventeens = 0;
      let nineteens = 0;
      while (remaining > 1 && remaining % 7 === 0) {
        sevens++;
        remaining /= 7;
      }
      while (remaining > 1 && remaining % 11 === 0) {
        elevens++;
        remaining /= 11;
      }
      while (remaining > 1 && remaining % 13 === 0) {
        thirteens++;
        remaining /= 13;
      }
      while (remaining > 1 && remaining % 17 === 0) {
        seventeens++;
        remaining /= 17;
      }
      while (remaining > 1 && remaining % 19 === 0) {
        nineteens++;
        remaining /= 19;
      }
      for (const [factor, scale] of [[9, 8], [5, 4], [3, 2]] as const) {
        while (remaining > 1 && remaining % factor === 0) {
          scales.push(scale);
          remaining /= factor;
        }
      }
      if (remaining === 1 && (scales.length > 0 || sevens > 0 || elevens > 0 || thirteens > 0 || seventeens > 0 || nineteens > 0)) {
        const scratch = dest === R10 ? R11 : R10;
        for (let i = 0; i < sevens; i++) {
          movReg(scratch, dest, ctx);
          shiftLeftImm(scratch, 3, ctx);
          subReg(scratch, dest, ctx);
          movReg(dest, scratch, ctx);
        }
        for (let i = 0; i < elevens; i++) {
          movReg(scratch, dest, ctx);
          shiftLeftImm(scratch, 3, ctx);
          leaScaleAdd(dest, 2, ctx);
          addReg(scratch, dest, ctx);
          movReg(dest, scratch, ctx);
        }
        for (let i = 0; i < thirteens; i++) {
          movReg(scratch, dest, ctx);
          shiftLeftImm(scratch, 4, ctx);
          leaScaleAdd(dest, 2, ctx);
          subReg(scratch, dest, ctx);
          movReg(dest, scratch, ctx);
        }
        for (let i = 0; i < seventeens; i++) {
          movReg(scratch, dest, ctx);
          shiftLeftImm(scratch, 4, ctx);
          addReg(scratch, dest, ctx);
          movReg(dest, scratch, ctx);
        }
        for (let i = 0; i < nineteens; i++) {
          movReg(scratch, dest, ctx);
          shiftLeftImm(scratch, 4, ctx);
          leaScaleAdd(dest, 2, ctx);
          addReg(scratch, dest, ctx);
          movReg(dest, scratch, ctx);
        }
        for (const scale of scales) leaScaleAdd(dest, scale, ctx);
        if (value.imm < 0) neg(dest, ctx);
        return true;
      }

      let shift = 2;
      while (shift <= 30 && multiplier !== 2 ** shift - 1 && multiplier !== 2 ** shift + 1) shift++;
      if (shift <= 30) {
        const scratch = dest === R10 ? R11 : R10;
        movReg(scratch, dest, ctx);
        shiftLeftImm(scratch, shift, ctx);
        if (multiplier === 2 ** shift + 1) addReg(scratch, dest, ctx);
        else subReg(scratch, dest, ctx);
        movReg(dest, scratch, ctx);
        if (value.imm < 0) neg(dest, ctx);
        return true;
      }
    }
    if (op === BIN_MUL && value.imm > 1 && value.imm <= 0x40000000 &&
        Number.isInteger(Math.log2(value.imm))) {
      const shift = Math.log2(value.imm);
      if (shift >= 1) {
        shiftLeftImm(dest, shift, ctx);
        return true;
      }
    }
    if (op === BIN_MUL && value.imm < -1 && value.imm >= -0x40000000 &&
        Number.isInteger(Math.log2(-value.imm))) {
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
      bitwiseImm("and", scratch, divisorMagnitude - 1, ctx);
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
      bitwiseImm("and", scratch, divisorMagnitude - 1, ctx);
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
