import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import type { Operand } from "./control-flow";
import { addImm, addReg, cmp, divMod, imulImm, imulReg, jccFalse, jmp, movImm, movReg, patchJump, popReg, pushReg, subImm, subReg } from "./control-flow";
import type { BinOp } from "./ops";
import { BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV, BIN_MOD, BIN_POW, CMP_NE } from "./ops";

const ARITH_RAX = 0;
const R_R10 = 10;
const R_R11 = 11;

type ExpressionEvaluator = (dest: number, expression: ts.Expression, ctx: CompilerContext) => boolean;
type OperandResolver = (expression: ts.Expression, ctx: CompilerContext) => Operand | undefined;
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

  const simple = resolveOperand(expression, ctx);
  if (simple) return simple;

  const scratch = dest === ARITH_RAX ? R_R11 : ARITH_RAX;
  if (expression.kind === SyntaxKind.BinaryExpression || expression.kind === SyntaxKind.ParenthesizedExpression) {
    const guarded = containsDivMod(expression) && (dest === ARITH_RAX || dest === R_R10 || dest === R_R11);
    if (guarded) pushReg(dest, ctx);
    const ok = evaluate(scratch, expression, ctx);
    if (guarded) popReg(dest, ctx);
    if (ok) return { reg: scratch };
  }

  return undefined;
}

function applyDivision(
  dest: number, right: ts.Expression, modulo: boolean, ctx: CompilerContext,
  evaluate: ExpressionEvaluator, resolveOperand: OperandResolver,
): boolean {
  const simple = resolveOperand(right, ctx);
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

export function applyExpressionBinaryOperation(
  dest: number, op: BinOp, right: ts.Expression, ctx: CompilerContext, callbacks: ArithmeticCallbacks,
): boolean {
  if (op === BIN_DIV || op === BIN_MOD)
    return applyDivision(dest, right, op === BIN_MOD, ctx, callbacks.evaluate, callbacks.resolveOperand);

  const rhs = resolveRightOperand(right, dest, ctx, callbacks.evaluate, callbacks.resolveOperand, callbacks.containsDivMod);
  if (!rhs) return false;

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
  }
  return false;
}

export function applyExpressionOperation(
  dest: number, op: BinOp, right: ts.Expression, ctx: CompilerContext, callbacks: ArithmeticCallbacks,
): boolean {
  return applyExpressionBinaryOperation(dest, op, right, ctx, callbacks);
}
