import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import type { Operand } from "./control-flow";
import {
  addImm, addReg, cmp, divMod, imulImm, imulReg, jccFalse, jmp, movImm, movReg,
  patchJump, popReg, pushReg, subImm, subReg, signExtend32To64,
} from "./control-flow";
import { bitwise32Imm, bitwise32Reg, shiftLeft32Imm, shiftRight32ArithmeticImm, shiftRight32LogicalImm, shiftLeft32Cl, shiftRight32ArithmeticCl, shiftRight32LogicalCl, JS_SHIFT_COUNT_MASK } from "./bitwise";
import type { BinOp } from "./ops";
import {
  BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV, BIN_MOD, BIN_POW,
  BIN_AND, BIN_OR, BIN_XOR, BIN_SHL, BIN_SHR, BIN_USHR, CMP_NE,
} from "./ops";

const ARITH_RAX = 0;
const R_R10 = 10;
const R_R11 = 11;

type ExpressionEvaluator = (dest: number, expression: ts.Expression, ctx: CompilerContext) => boolean;
type OperandResolver = (expression: ts.Expression, ctx: CompilerContext, scratch?: number) => Operand | undefined;
type DivisionScanner = (node: ts.Node) => boolean;
type ArithmeticCallbacks = { evaluate: ExpressionEvaluator; resolveOperand: OperandResolver; containsDivMod: DivisionScanner };

function resolveRightOperand(
  expression: ts.Expression, dest: number, ctx: CompilerContext,
  evaluate: ExpressionEvaluator, resolveOperand: OperandResolver, containsDivMod: DivisionScanner,
): Operand | undefined {
  if (expression.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expression as ts.PrefixUnaryExpression;
    if (unary.operator === SyntaxKind.MinusToken && unary.operand.kind === SyntaxKind.NumericLiteral)
      return { imm: -Number((unary.operand as ts.NumericLiteral).text) };
  }

  const scratch = dest === R_R10 ? R_R11 : R_R10;
  const simple = resolveOperand(expression, ctx, scratch);
  if (simple) return simple;

  const expressionScratch = dest === ARITH_RAX ? R_R11 : ARITH_RAX;
  if (expression.kind === SyntaxKind.BinaryExpression || expression.kind === SyntaxKind.ParenthesizedExpression) {
    const guarded = containsDivMod(expression) && (dest === ARITH_RAX || dest === R_R10 || dest === R_R11);
    if (guarded) pushReg(dest, ctx);
    const ok = evaluate(expressionScratch, expression, ctx);
    if (guarded) popReg(dest, ctx);
    if (ok) return { reg: expressionScratch };
  }

  return undefined;
}

function applyDivision(
  dest: number, right: ts.Expression, modulo: boolean, ctx: CompilerContext,
  evaluate: ExpressionEvaluator, resolveOperand: OperandResolver,
): boolean {
  const simple = resolveOperand(right, ctx, dest === R_R10 ? R_R11 : R_R10);
  if (simple && "reg" in simple) {
    divMod(dest, dest, simple.reg, modulo, ctx);
    return true;
  }
  const scratch = dest === R_R10 ? R_R11 : R_R10;
  if (simple && "imm" in simple) movImm(scratch, simple.imm, ctx);
  else if (!evaluate(scratch, right, ctx)) return false;
  divMod(dest, dest, scratch, modulo, ctx);
  return true;
}

function applyExpressionShift(
  dest: number, op: BinOp, rhs: Operand, ctx: CompilerContext,
): boolean {
  if (dest === 1) return false;
  if ("imm" in rhs) {
    const amount = rhs.imm & JS_SHIFT_COUNT_MASK;
    if (op === BIN_SHL) shiftLeft32Imm(dest, amount, ctx);
    else if (op === BIN_SHR) shiftRight32ArithmeticImm(dest, amount, ctx);
    else shiftRight32LogicalImm(dest, amount, ctx);
  } else {
    if (rhs.reg === dest) {
      // Copy before loading CL; the shift source and destination may alias.
      const scratch = dest === R_R10 ? R_R11 : R_R10;
      movReg(scratch, rhs.reg, ctx);
      pushReg(1, ctx);
      movReg(1, scratch, ctx);
    } else {
      pushReg(1, ctx);
      movReg(1, rhs.reg, ctx);
    }
    if (op === BIN_SHL) shiftLeft32Cl(dest, ctx);
    else if (op === BIN_SHR) shiftRight32ArithmeticCl(dest, ctx);
    else shiftRight32LogicalCl(dest, ctx);
    popReg(1, ctx);
  }
  if (op !== BIN_USHR) signExtend32To64(dest, ctx);
  return true;
}

export function applyExpressionBinaryOperation(
  dest: number, op: BinOp, right: ts.Expression, ctx: CompilerContext, callbacks: ArithmeticCallbacks,
): boolean {
  if (op === BIN_DIV || op === BIN_MOD)
    return applyDivision(dest, right, op === BIN_MOD, ctx, callbacks.evaluate, callbacks.resolveOperand);

  const rhs = resolveRightOperand(right, dest, ctx, callbacks.evaluate, callbacks.resolveOperand, callbacks.containsDivMod);
  if (!rhs) return false;

  if (op === BIN_SHL || op === BIN_SHR || op === BIN_USHR)
    return applyExpressionShift(dest, op, rhs, ctx);

  if (op === BIN_POW) {
    if (dest === ARITH_RAX) return false;
    const exponent = dest === R_R10 ? R_R11 : R_R10;
    if ("imm" in rhs) {
      if (!Number.isSafeInteger(rhs.imm) || rhs.imm < 0) return false;
      movImm(exponent, rhs.imm, ctx);
    } else if (rhs.reg !== exponent) {
      movReg(exponent, rhs.reg, ctx);
    }
    pushReg(ARITH_RAX, ctx);
    movImm(ARITH_RAX, 1, ctx);
    const loop = ctx.instructs.length;
    cmp({ reg: exponent }, { imm: 0 }, ctx);
    const done = jccFalse(CMP_NE, ctx);
    imulReg(ARITH_RAX, dest, ctx);
    subImm(exponent, 1, ctx);
    const repeat = jmp(ctx);
    patchJump(repeat, loop, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    movReg(dest, ARITH_RAX, ctx);
    popReg(ARITH_RAX, ctx);
    return true;
  }

  switch (op) {
    case BIN_ADD:
      if ("imm" in rhs) addImm(dest, rhs.imm, ctx); else addReg(dest, rhs.reg, ctx);
      return true;
    case BIN_SUB:
      if ("imm" in rhs) subImm(dest, rhs.imm, ctx); else subReg(dest, rhs.reg, ctx);
      return true;
    case BIN_MUL:
      if ("imm" in rhs) {
        if (rhs.imm >= -0x80000000 && rhs.imm <= 0x7fffffff) {
          imulImm(dest, rhs.imm, ctx);
        } else {
          // IMUL's immediate form sign-extends imm32; preserve wider safe
          // integers by materializing the full value with MOVABS first.
          const scratch = dest === R_R10 ? R_R11 : R_R10;
          movImm(scratch, rhs.imm, ctx);
          imulReg(dest, scratch, ctx);
        }
      } else {
        imulReg(dest, rhs.reg, ctx);
      }
      return true;
    case BIN_AND:
      if ("imm" in rhs) bitwise32Imm(SyntaxKind.AmpersandToken, dest, rhs.imm >>> 0, ctx);
      else bitwise32Reg(SyntaxKind.AmpersandToken, dest, rhs.reg, ctx);
      signExtend32To64(dest, ctx);
      return true;
    case BIN_OR:
      if ("imm" in rhs) bitwise32Imm(SyntaxKind.BarToken, dest, rhs.imm >>> 0, ctx);
      else bitwise32Reg(SyntaxKind.BarToken, dest, rhs.reg, ctx);
      signExtend32To64(dest, ctx);
      return true;
    case BIN_XOR:
      if ("imm" in rhs) bitwise32Imm(SyntaxKind.CaretToken, dest, rhs.imm >>> 0, ctx);
      else bitwise32Reg(SyntaxKind.CaretToken, dest, rhs.reg, ctx);
      signExtend32To64(dest, ctx);
      return true;
  }
  return false;
}

export function applyExpressionOperation(
  dest: number, op: BinOp, right: ts.Expression, ctx: CompilerContext, callbacks: ArithmeticCallbacks,
): boolean {
  return applyExpressionBinaryOperation(dest, op, right, ctx, callbacks);
}
