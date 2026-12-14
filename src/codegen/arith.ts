import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { CompilerContext } from "./context";
import { readIntern } from "../name";
import { readNameId } from "../name";
import {
  cvtsi2sd, floatBinary, floatNeg, movQRegFromXmm,
  movQXmmFromReg, movFloatImm, movReg, popReg, pushReg,
} from "./control-flow";
import { numericLiteral } from "./tables";

const ARITH_RAX = 0;
const ARITH_R10 = 10;
const ARITH_XMM0 = 0;
const ARITH_XMM1 = 1;

export function isFloatExpression(expr: ts.Expression, ctx: CompilerContext): boolean {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return isFloatExpression((expr as ts.ParenthesizedExpression).expression, ctx);
  if (expr.kind === SyntaxKind.NumericLiteral)
    return !Number.isSafeInteger(Number((expr as ts.NumericLiteral).text));
  if (expr.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(expr as ts.Identifier), ctx);
    return id !== -1 && ctx.floatVars[id] === 1;
  }
  if (expr.kind === SyntaxKind.CallExpression) {
    const call = expr as ts.CallExpression;
    if (call.expression.kind !== SyntaxKind.PropertyAccessExpression) return false;
    const access = call.expression as ts.PropertyAccessExpression;
    return access.expression.kind === SyntaxKind.Identifier &&
      identifierText(access.expression as ts.Identifier) === "Math" && identifierText(access.name) === "max";
  }
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expr as ts.PrefixUnaryExpression;
    return unary.operator === SyntaxKind.MinusToken &&
      (isFloatExpression(unary.operand, ctx) || numericLiteral(unary.operand) === 0);
  }
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const op = binary.operatorToken.kind;
    if (op === SyntaxKind.PlusToken || op === SyntaxKind.MinusToken ||
        op === SyntaxKind.AsteriskToken || op === SyntaxKind.SlashToken)
      return isFloatExpression(binary.left, ctx) || isFloatExpression(binary.right, ctx);
  }
  return false;
}

type ExprLowerer = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type LowerCall = (call: ts.CallExpression, ctx: CompilerContext, expr: ExprLowerer) => number | undefined;

export function floatValue(
  expr: ts.Expression,
  ctx: CompilerContext,
  evalExpr: ExprLowerer,
  lowerCall: LowerCall,
): boolean {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return floatValue((expr as ts.ParenthesizedExpression).expression, ctx, evalExpr, lowerCall);
  if (expr.kind === SyntaxKind.NumericLiteral) {
    movFloatImm(ARITH_RAX, Number((expr as ts.NumericLiteral).text), ctx);
    return true;
  }
  if (expr.kind === SyntaxKind.Identifier) {
    const constant = identifierText(expr as ts.Identifier);
    if (constant === "NaN") { movFloatImm(ARITH_RAX, Number.NaN, ctx); return true; }
    if (constant === "Infinity") { movFloatImm(ARITH_RAX, Number.POSITIVE_INFINITY, ctx); return true; }
    const nameId = readIntern(identifierText(expr as ts.Identifier), ctx);
    const reg = readNameId(nameId, ctx);
    if (reg === undefined) return false;
    if (ctx.floatVars[nameId] === 1) movReg(ARITH_RAX, reg, ctx);
    else {
      cvtsi2sd(ARITH_XMM0, reg, ctx);
      movQRegFromXmm(ARITH_RAX, ARITH_XMM0, ctx);
    }
    return true;
  }
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expr as ts.PrefixUnaryExpression;
    if (unary.operator !== SyntaxKind.MinusToken || !floatValue(unary.operand, ctx, evalExpr, lowerCall)) return false;
    floatNeg(ARITH_RAX, ctx);
    return true;
  }
  if (expr.kind === SyntaxKind.CallExpression) {
    const result = lowerCall(expr as ts.CallExpression, ctx, evalExpr);
    if (result === undefined) return false;
    if (isFloatExpression(expr, ctx)) {
      if (result !== ARITH_RAX) movReg(ARITH_RAX, result, ctx);
    } else {
      cvtsi2sd(ARITH_XMM0, result, ctx);
      movQRegFromXmm(ARITH_RAX, ARITH_XMM0, ctx);
    }
    return true;
  }
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const op = binary.operatorToken.kind;
    const floatOp = op === SyntaxKind.PlusToken ? "add" :
      op === SyntaxKind.MinusToken ? "sub" :
      op === SyntaxKind.AsteriskToken ? "mul" :
      op === SyntaxKind.SlashToken ? "div" : undefined;
    if (!floatOp || !floatValue(binary.left, ctx, evalExpr, lowerCall)) return false;
    pushReg(ARITH_RAX, ctx);
    if (!floatValue(binary.right, ctx, evalExpr, lowerCall)) { popReg(ARITH_RAX, ctx); return false; }
    movQXmmFromReg(ARITH_XMM1, ARITH_RAX, ctx);
    popReg(ARITH_R10, ctx);
    movReg(ARITH_RAX, ARITH_R10, ctx);
    movQXmmFromReg(ARITH_XMM0, ARITH_RAX, ctx);
    floatBinary(floatOp, ARITH_XMM0, ARITH_XMM1, ctx);
    movQRegFromXmm(ARITH_RAX, ARITH_XMM0, ctx);
    return true;
  }
  // Integer-valued operations and plugin expressions can enter a float
  // operation too; evaluate them using the normal lowering, then convert.
  if (!evalExpr(ARITH_RAX, expr, ctx)) return false;
  cvtsi2sd(ARITH_XMM0, ARITH_RAX, ctx);
  movQRegFromXmm(ARITH_RAX, ARITH_XMM0, ctx);
  return true;
}

export function floatAssignment(
  dest: number,
  op: "add" | "sub" | "mul" | "div",
  left: ts.Expression,
  right: ts.Expression,
  ctx: CompilerContext,
  evalExpr: ExprLowerer,
  lowerCall: LowerCall,
): boolean {
  if (!floatValue(left, ctx, evalExpr, lowerCall)) return false;
  pushReg(ARITH_RAX, ctx);
  if (!floatValue(right, ctx, evalExpr, lowerCall)) { popReg(ARITH_RAX, ctx); return false; }
  movQXmmFromReg(ARITH_XMM1, ARITH_RAX, ctx);
  popReg(ARITH_R10, ctx);
  movReg(ARITH_RAX, ARITH_R10, ctx);
  movQXmmFromReg(ARITH_XMM0, ARITH_RAX, ctx);
  floatBinary(op, ARITH_XMM0, ARITH_XMM1, ctx);
  movQRegFromXmm(dest, ARITH_XMM0, ctx);
  return true;
}
