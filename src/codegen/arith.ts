import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { CompilerContext } from "./context";
import { readIntern } from "../name";
import { readNameId } from "../name";
import {
  Cvtsi2sd, FloatBinary, FloatNeg, MovQRegFromXmm,
  MovQXmmFromReg, MovFloatImm, MovReg, PopReg, PushReg,
} from "./control-flow";
import { numericLiteral } from "./tables";

const RAX = 0;
const R10 = 10;
const XMM0 = 0;
const XMM1 = 1;

export function isFloatExpression(expr: ts.Expression, ctx: CompilerContext): boolean {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return isFloatExpression((expr as ts.ParenthesizedExpression).expression, ctx);
  if (expr.kind === SyntaxKind.NumericLiteral)
    return !Number.isSafeInteger(Number((expr as ts.NumericLiteral).text));
  if (expr.kind === SyntaxKind.Identifier) {
    const id = readIntern((expr as ts.Identifier).text, ctx);
    return id !== -1 && ctx.floatVars[id] === 1;
  }
  if (expr.kind === SyntaxKind.CallExpression) {
    const call = expr as ts.CallExpression;
    if (call.expression.kind !== SyntaxKind.PropertyAccessExpression) return false;
    const access = call.expression as ts.PropertyAccessExpression;
    return access.expression.kind === SyntaxKind.Identifier &&
      (access.expression as ts.Identifier).text === "Math" && access.name.text === "max";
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

type Expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type LowerCall = (call: ts.CallExpression, ctx: CompilerContext, Expr: Expr) => number | undefined;

export function FloatValue(
  expr: ts.Expression,
  ctx: CompilerContext,
  Expr: Expr,
  lowerCall: LowerCall,
): boolean {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return FloatValue((expr as ts.ParenthesizedExpression).expression, ctx, Expr, lowerCall);
  if (expr.kind === SyntaxKind.NumericLiteral) {
    MovFloatImm(RAX, Number((expr as ts.NumericLiteral).text), ctx);
    return true;
  }
  if (expr.kind === SyntaxKind.Identifier) {
    const constant = (expr as ts.Identifier).text;
    if (constant === "NaN") { MovFloatImm(RAX, Number.NaN, ctx); return true; }
    if (constant === "Infinity") { MovFloatImm(RAX, Number.POSITIVE_INFINITY, ctx); return true; }
    const nameId = readIntern((expr as ts.Identifier).text, ctx);
    const reg = readNameId(nameId, ctx);
    if (reg === undefined) return false;
    if (ctx.floatVars[nameId] === 1) MovReg(RAX, reg, ctx);
    else {
      Cvtsi2sd(XMM0, reg, ctx);
      MovQRegFromXmm(RAX, XMM0, ctx);
    }
    return true;
  }
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expr as ts.PrefixUnaryExpression;
    if (unary.operator !== SyntaxKind.MinusToken || !FloatValue(unary.operand, ctx, Expr, lowerCall)) return false;
    FloatNeg(RAX, ctx);
    return true;
  }
  if (expr.kind === SyntaxKind.CallExpression) {
    const result = lowerCall(expr as ts.CallExpression, ctx, Expr);
    if (result === undefined) return false;
    if (isFloatExpression(expr, ctx)) {
      if (result !== RAX) MovReg(RAX, result, ctx);
    } else {
      Cvtsi2sd(XMM0, result, ctx);
      MovQRegFromXmm(RAX, XMM0, ctx);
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
    if (!floatOp || !FloatValue(binary.left, ctx, Expr, lowerCall)) return false;
    PushReg(RAX, ctx);
    if (!FloatValue(binary.right, ctx, Expr, lowerCall)) { PopReg(RAX, ctx); return false; }
    MovQXmmFromReg(XMM1, RAX, ctx);
    PopReg(R10, ctx);
    MovReg(RAX, R10, ctx);
    MovQXmmFromReg(XMM0, RAX, ctx);
    FloatBinary(floatOp, XMM0, XMM1, ctx);
    MovQRegFromXmm(RAX, XMM0, ctx);
    return true;
  }
  // Integer-valued operations and plugin expressions can enter a float
  // operation too; evaluate them using the normal lowering, then convert.
  if (!Expr(RAX, expr, ctx)) return false;
  Cvtsi2sd(XMM0, RAX, ctx);
  MovQRegFromXmm(RAX, XMM0, ctx);
  return true;
}

export function FloatAssignment(
  dest: number,
  op: "add" | "sub" | "mul" | "div",
  left: ts.Expression,
  right: ts.Expression,
  ctx: CompilerContext,
  Expr: Expr,
  lowerCall: LowerCall,
): boolean {
  if (!FloatValue(left, ctx, Expr, lowerCall)) return false;
  PushReg(RAX, ctx);
  if (!FloatValue(right, ctx, Expr, lowerCall)) { PopReg(RAX, ctx); return false; }
  MovQXmmFromReg(XMM1, RAX, ctx);
  PopReg(R10, ctx);
  MovReg(RAX, R10, ctx);
  MovQXmmFromReg(XMM0, RAX, ctx);
  FloatBinary(op, XMM0, XMM1, ctx);
  MovQRegFromXmm(dest, XMM0, ctx);
  return true;
}
