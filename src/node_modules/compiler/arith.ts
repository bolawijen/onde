import type * as ts from "typescript";
import { numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { astText, astNameId, astTextEquals } from "./ast-text";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern } from "../name";
import { readNameId, readNameLocation } from "../name";
import { loadNameLocation } from "./local-storage";
import {
  addImm, cvtsi2sd, floatBinary, floatNeg, movQRegFromXmm,
  movQXmmFromReg, movFloatImm, movReg, popReg, pushReg, subImm,
} from "./control-flow";
import type { FloatBinaryOp } from "./control-flow";
import { BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV } from "./ops";
import type { BinOp } from "./ops";
import { numericLiteral, objectPropertySlotById, PROP_FLOAT } from "./tables";
import { constantNumber } from "./eval-constants";
import { objectAccess } from "./object";
import { isIntegerExpression } from "./eval-integers";
import { tableTypeof } from "./call-types";
import { objectValueLayout } from "./eval-object-layout";
import { funcIndexById } from "./functions";

const RAX = 0;
const R10 = 10;
const XMM0 = 0;
const XMM1 = 1;


/** Source-table counterpart of isFloatExpression for the native parser frontend. */
export function isFloatTableExpression(
  table: AstTable,
  expression: number,
  ctx: CompilerContext,
  depth = 0,
): boolean {
  if (expression < 0 || depth > 64) return false;
  const kind = table.kinds[expression];
  if (kind === SyntaxKind.ParenthesizedExpression ||
      kind === SyntaxKind.AsExpression ||
      kind === SyntaxKind.NonNullExpression ||
      kind === SyntaxKind.SatisfiesExpression)
    return isFloatTableExpression(table, table.firstChildren[expression], ctx, depth + 1);

  if (kind === SyntaxKind.NumericLiteral) {
    const value = numericLiteralValue(table, expression);
    if (value !== value) return true;
    if (value % 1 !== 0) return true;
    if (value < -9007199254740991) return true;
    return value > 9007199254740991;
  }
  if (kind === SyntaxKind.Identifier) {
    if (astTextEquals(table, expression, "NaN")) return true;
    if (astTextEquals(table, expression, "Infinity")) return true;
    const id = astNameId(table, expression, ctx);
    if (id < 0) return false;
    return ctx.floatVars[id] === 1;
  }
  if (kind === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[expression];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    if (receiver < 0 || property < 0) return false;
    const layout = objectValueLayout(table, receiver, ctx);
    const slot = objectPropertySlotById(layout, astNameId(table, property, ctx), ctx);
    return slot >= 0 && ctx.objectPropValueTypes[slot] === PROP_FLOAT;
  }
  if (kind === SyntaxKind.CallExpression) {
    const callee = table.firstChildren[expression];
    if (callee < 0) return false;
    if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
      const receiver = table.firstChildren[callee];
      const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
      return receiver >= 0 && property >= 0 &&
        table.kinds[receiver] === SyntaxKind.Identifier &&
        astTextEquals(table, receiver, "Math") && astTextEquals(table, property, "max");
    }
    if (table.kinds[callee] !== SyntaxKind.Identifier) return false;
    const functionId = astNameId(table, callee, ctx);
    const functionIndex = funcIndexById(functionId, ctx);
    if (functionIndex < 0) return false;
    const functionSource = ctx.funcSources[functionIndex] as AstTable | undefined;
    const declaration = ctx.funcStmts[functionIndex];
    if (functionSource === undefined) return false;
    if (functionSource.kinds === undefined) return false;
    if (declaration < 0) return false;
    if (functionSource.kinds[declaration] !== SyntaxKind.FunctionDeclaration) return false;
    let body = functionSource.firstChildren[declaration];
    while (body !== -1) {
      const bodyKind = functionSource.kinds[body];
      if (bodyKind === SyntaxKind.Block) break;
      body = functionSource.nextSiblings[body];
    }
    if (body === -1) return false;
    const statement = functionSource.firstChildren[body];
    if (statement === -1) return false;
    if (functionSource.kinds[statement] !== SyntaxKind.ReturnStatement) return false;
    if (functionSource.nextSiblings[statement] !== -1) return false;
    const returnValue = functionSource.firstChildren[statement];
    if (returnValue === -1) return false;
    return isFloatTableExpression(functionSource, returnValue, ctx, depth + 1);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operand = table.firstChildren[expression];
    const operator = table.operatorKinds[expression];
    if (operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) {
      if (operand < 0) return false;
      return isFloatTableExpression(table, operand, ctx, depth + 1);
    }
    if (operator !== SyntaxKind.MinusToken || operand < 0) return false;
    if (isFloatTableExpression(table, operand, ctx, depth + 1)) return true;
    if (table.kinds[operand] !== SyntaxKind.NumericLiteral) return false;
    return numericLiteralValue(table, operand) === 0;
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const operand = table.firstChildren[expression];
    const operator = table.operatorKinds[expression];
    if (operator !== SyntaxKind.PlusPlusToken && operator !== SyntaxKind.MinusMinusToken)
      return false;
    if (operand < 0) return false;
    return isFloatTableExpression(table, operand, ctx, depth + 1);
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[expression];
    const whenTrue = condition < 0 ? -1 : table.nextSiblings[condition];
    const whenFalse = whenTrue < 0 ? -1 : table.nextSiblings[whenTrue];
    // Only classify a conditional as float when every runtime arm is already
    // in the float64 representation. Mixed int/float arms need per-arm casts.
    if (whenTrue < 0 || whenFalse < 0) return false;
    if (!isFloatTableExpression(table, whenTrue, ctx, depth + 1)) return false;
    return isFloatTableExpression(table, whenFalse, ctx, depth + 1);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = table.operatorKinds[expression];
    const left = table.firstChildren[expression];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    if (operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.BarBarToken) {
      if (left < 0 || right < 0) return false;
      if (!isFloatTableExpression(table, left, ctx, depth + 1)) return false;
      return isFloatTableExpression(table, right, ctx, depth + 1);
    }
    if (operator !== SyntaxKind.PlusToken && operator !== SyntaxKind.MinusToken &&
        operator !== SyntaxKind.AsteriskToken && operator !== SyntaxKind.SlashToken)
      return false;
    // JavaScript division always produces a Number and may produce a
    // fractional result even when both operands are integer-valued.
    if (operator === SyntaxKind.SlashToken) return true;
    if (isFloatTableExpression(table, left, ctx, depth + 1)) return true;
    return isFloatTableExpression(table, right, ctx, depth + 1);
  }
  return false;
}

export function isFloatExpression(expr: ts.Expression, ctx: CompilerContext): boolean {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return isFloatExpression((expr as ts.ParenthesizedExpression).expression, ctx);
  if (expr.kind === SyntaxKind.NumericLiteral) return false;
  if (expr.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(expr as ts.Identifier), ctx);
    return id !== -1 && ctx.floatVars[id] === 1;
  }
  if (expr.kind === SyntaxKind.PropertyAccessExpression) {
    const access = objectAccess(expr, ctx);
    return access !== undefined && access.slot >= 0 &&
      ctx.objectPropValueTypes[access.slot] === PROP_FLOAT;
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
    if (unary.operator === SyntaxKind.PlusPlusToken || unary.operator === SyntaxKind.MinusMinusToken)
      return isFloatExpression(unary.operand, ctx);
    return unary.operator === SyntaxKind.MinusToken &&
      (isFloatExpression(unary.operand, ctx) || numericLiteral(unary.operand) === 0);
  }
  if (expr.kind === SyntaxKind.PostfixUnaryExpression) {
    const unary = expr as ts.PostfixUnaryExpression;
    return (unary.operator === SyntaxKind.PlusPlusToken || unary.operator === SyntaxKind.MinusMinusToken) &&
      isFloatExpression(unary.operand, ctx);
  }
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const op = binary.operatorToken.kind;
    if (op === SyntaxKind.PlusToken || op === SyntaxKind.MinusToken ||
        op === SyntaxKind.AsteriskToken || op === SyntaxKind.SlashToken)
      return op === SyntaxKind.SlashToken ||
        isFloatExpression(binary.left, ctx) || isFloatExpression(binary.right, ctx);
  }
  return false;
}



function pushAlignedFloatTemporary(ctx: CompilerContext): void {
  // Function frames keep RSP 16-byte aligned before a call. Save the left
  // operand, then add one word of padding so a nested call in the right
  // operand still sees that alignment.
  pushReg(RAX, ctx);
  subImm(4, 8, ctx);
}

function popAlignedFloatTemporary(ctx: CompilerContext): void {
  addImm(4, 8, ctx);
  popReg(R10, ctx);
}

type TableExpressionLowerer = (
  dest: number, table: AstTable, ctx: CompilerContext, index: number,
) => boolean;

function tableFloatOperandValue(
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  evaluate: TableExpressionLowerer,
  depth: number,
): boolean {
  if (isFloatTableExpression(table, index, ctx, depth + 1))
    return tableFloatValueToRax(table, index, ctx, evaluate, depth + 1);
  // Only convert values proven to be Int32/Int53-style integers or booleans.
  // Object properties, array elements and unknown calls may already contain
  // IEEE-754 bits; treating those bits as a signed integer would corrupt them.
  if (!isIntegerExpression(table, index, ctx) && tableTypeof(table, index, ctx) !== "boolean")
    return false;
  if (!evaluate(RAX, table, ctx, index)) return false;
  cvtsi2sd(XMM0, RAX, ctx);
  movQRegFromXmm(RAX, XMM0, ctx);
  return true;
}

function tableFloatValueToRax(
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  evaluate: TableExpressionLowerer,
  depth: number,
): boolean {
  if (index < 0 || depth > 64) return false;
  const kind = table.kinds[index];
  if (kind === SyntaxKind.ParenthesizedExpression ||
      kind === SyntaxKind.AsExpression ||
      kind === SyntaxKind.NonNullExpression ||
      kind === SyntaxKind.SatisfiesExpression)
    return tableFloatValueToRax(table, table.firstChildren[index], ctx, evaluate, depth + 1);

  if (kind === SyntaxKind.NumericLiteral) {
    const value = numericLiteralValue(table, index);
    movFloatImm(RAX, value, ctx);
    return true;
  }

  if (kind === SyntaxKind.Identifier) {
    if (astTextEquals(table, index, "NaN")) {
      movFloatImm(RAX, Number.NaN, ctx);
      return true;
    }
    if (astTextEquals(table, index, "Infinity")) {
      movFloatImm(RAX, Number.POSITIVE_INFINITY, ctx);
      return true;
    }
    // Const numeric bindings have no runtime register; materialise their
    // compile-time value directly as the binary64 payload.
    const constant = constantNumber(table, index, ctx);
    if (constant !== undefined) {
      movFloatImm(RAX, constant, ctx);
      return true;
    }
    const nameId = astNameId(table, index, ctx);
    const location = readNameLocation(nameId, ctx);
    const register = location?.kind === "global" && location.register !== undefined
      ? location.register
      : location ? R10 : readNameId(nameId, ctx);
    if (register === undefined) return false;
    if (location && !(location.kind === "global" && location.register !== undefined))
      loadNameLocation(R10, location, ctx.functionFrame ?? undefined, ctx);
    if (nameId >= 0 && ctx.floatVars[nameId] === 1) {
      if (register !== RAX) movReg(RAX, register, ctx);
    } else {
      cvtsi2sd(XMM0, register, ctx);
      movQRegFromXmm(RAX, XMM0, ctx);
    }
    return true;
  }

  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[index];
    const operand = table.firstChildren[index];
    if (operator === SyntaxKind.MinusToken) {
      if (!tableFloatOperandValue(table, operand, ctx, evaluate, depth + 1)) return false;
      floatNeg(RAX, ctx);
      return true;
    }
    if ((operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) &&
        isFloatTableExpression(table, index, ctx))
      return evaluate(RAX, table, ctx, index);
    return false;
  }

  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const operator = table.operatorKinds[index];
    if ((operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) &&
        isFloatTableExpression(table, index, ctx))
      return evaluate(RAX, table, ctx, index);
    return false;
  }

  if (kind === SyntaxKind.BinaryExpression) {
    const operator = table.operatorKinds[index];
    if (operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.BarBarToken)
      return evaluate(RAX, table, ctx, index);
    const floatOp = operator === SyntaxKind.PlusToken ? SyntaxKind.PlusToken :
      operator === SyntaxKind.MinusToken ? SyntaxKind.MinusToken :
      operator === SyntaxKind.AsteriskToken ? SyntaxKind.AsteriskToken :
      operator === SyntaxKind.SlashToken ? SyntaxKind.SlashToken : undefined;
    if (floatOp === undefined) return false;
    const left = table.firstChildren[index];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    if (left < 0 || right < 0 ||
        !tableFloatOperandValue(table, left, ctx, evaluate, depth + 1)) return false;
    pushAlignedFloatTemporary(ctx);
    if (!tableFloatOperandValue(table, right, ctx, evaluate, depth + 1)) {
      popAlignedFloatTemporary(ctx);
      return false;
    }
    movQXmmFromReg(XMM1, RAX, ctx);
    popAlignedFloatTemporary(ctx);
    movReg(RAX, R10, ctx);
    movQXmmFromReg(XMM0, RAX, ctx);
    floatBinary(floatOp, XMM0, XMM1, ctx);
    movQRegFromXmm(RAX, XMM0, ctx);
    return true;
  }

  // Math.max is currently the only native table call classified as a float.
  // Its call ABI already returns the float64 bit-pattern in a GPR.
  if (kind === SyntaxKind.ConditionalExpression)
    return evaluate(RAX, table, ctx, index);

  if (kind === SyntaxKind.CallExpression || kind === SyntaxKind.PropertyAccessExpression)
    return evaluate(RAX, table, ctx, index);
  return false;
}


/** Emit one IEEE-754 Number increment/decrement and leave the updated bits in dest. */
export function floatTableStep(
  dest: number,
  table: AstTable,
  index: number,
  increment: boolean,
  ctx: CompilerContext,
  evaluate: TableExpressionLowerer,
): boolean {
  if (!isFloatTableExpression(table, index, ctx)) return false;
  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!tableFloatValueToRax(table, index, ctx, evaluate, 0)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return false;
  }
  movQXmmFromReg(XMM0, RAX, ctx);
  movFloatImm(RAX, 1, ctx);
  movQXmmFromReg(XMM1, RAX, ctx);
  floatBinary(increment ? SyntaxKind.PlusToken : SyntaxKind.MinusToken, XMM0, XMM1, ctx);
  movQRegFromXmm(dest, XMM0, ctx);
  return true;
}

/** Evaluate a source-table Number expression and leave its float64 bits in dest. */
export function floatTableValue(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  evaluate: TableExpressionLowerer,
): boolean {
  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!tableFloatValueToRax(table, index, ctx, evaluate, 0)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return false;
  }
  if (dest !== RAX) movReg(dest, RAX, ctx);
  return true;
}

/** IEEE-754 compound assignment for native source-table identifiers. */
export function floatTableAssignment(
  dest: number,
  table: AstTable,
  left: number,
  right: number,
  operator: number,
  ctx: CompilerContext,
  evaluate: TableExpressionLowerer,
): boolean {
  const floatOp = operator === SyntaxKind.PlusEqualsToken ? SyntaxKind.PlusEqualsToken :
    operator === SyntaxKind.MinusEqualsToken ? SyntaxKind.MinusEqualsToken :
    operator === SyntaxKind.AsteriskEqualsToken ? SyntaxKind.AsteriskEqualsToken :
    operator === SyntaxKind.SlashEqualsToken ? SyntaxKind.SlashEqualsToken : undefined;
  if (floatOp === undefined) return false;
  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!tableFloatOperandValue(table, left, ctx, evaluate, 0)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return false;
  }
  pushAlignedFloatTemporary(ctx);
  if (!tableFloatOperandValue(table, right, ctx, evaluate, 0)) {
    popAlignedFloatTemporary(ctx);
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return false;
  }
  movQXmmFromReg(XMM1, RAX, ctx);
  popAlignedFloatTemporary(ctx);
  movReg(RAX, R10, ctx);
  movQXmmFromReg(XMM0, RAX, ctx);
  floatBinary(floatOp, XMM0, XMM1, ctx);
  movQRegFromXmm(dest, XMM0, ctx);
  return true;
}


/** Apply a float compound operator to an already-loaded object-property value. */
export function floatTableCompoundFromValue(
  dest: number,
  initialIsFloat: boolean,
  table: AstTable,
  right: number,
  operator: number,
  ctx: CompilerContext,
  evaluate: TableExpressionLowerer,
): boolean {
  const floatOp = operator === SyntaxKind.PlusEqualsToken ? SyntaxKind.PlusToken :
    operator === SyntaxKind.MinusEqualsToken ? SyntaxKind.MinusToken :
    operator === SyntaxKind.AsteriskEqualsToken ? SyntaxKind.AsteriskToken :
    operator === SyntaxKind.SlashEqualsToken ? SyntaxKind.SlashToken : undefined;
  if (floatOp === undefined) return false;

  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;

  // The property was read before evaluating the RHS, as required by JS
  // compound-assignment ordering. Convert only known integer/boolean slots.
  if (!initialIsFloat) {
    cvtsi2sd(XMM0, dest, ctx);
    movQRegFromXmm(dest, XMM0, ctx);
  }
  movReg(RAX, dest, ctx);
  pushAlignedFloatTemporary(ctx);
  if (!tableFloatOperandValue(table, right, ctx, evaluate, 0)) {
    popAlignedFloatTemporary(ctx);
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return false;
  }

  movQXmmFromReg(XMM1, RAX, ctx);
  popAlignedFloatTemporary(ctx);
  movReg(RAX, R10, ctx);
  movQXmmFromReg(XMM0, RAX, ctx);
  floatBinary(floatOp, XMM0, XMM1, ctx);
  movQRegFromXmm(dest, XMM0, ctx);
  return true;
}


type ExprLowerer = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type CallExpressionLowerer = (call: ts.CallExpression, ctx: CompilerContext, expr: ExprLowerer) => number | undefined;

export function floatValue(
  expr: ts.Expression,
  ctx: CompilerContext,
  evalExpr: ExprLowerer,
  callExpression: CallExpressionLowerer,
): boolean {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return floatValue((expr as ts.ParenthesizedExpression).expression, ctx, evalExpr, callExpression);
  if (expr.kind === SyntaxKind.NumericLiteral) return false;
  if (expr.kind === SyntaxKind.Identifier) {
    const constant = identifierText(expr as ts.Identifier);
    if (constant === "NaN") { movFloatImm(RAX, Number.NaN, ctx); return true; }
    if (constant === "Infinity") { movFloatImm(RAX, Number.POSITIVE_INFINITY, ctx); return true; }
    const nameId = readIntern(identifierText(expr as ts.Identifier), ctx);
    const location = readNameLocation(nameId, ctx);
    const reg = location?.kind === "global" && location.register !== undefined
      ? location.register : location ? 10 : readNameId(nameId, ctx);
    if (reg === undefined) return false;
    if (location && !(location.kind === "global" && location.register !== undefined))
      loadNameLocation(10, location, ctx.functionFrame ?? undefined, ctx);
    if (ctx.floatVars[nameId] === 1) movReg(RAX, reg, ctx);
    else {
      cvtsi2sd(XMM0, reg, ctx);
      movQRegFromXmm(RAX, XMM0, ctx);
    }
    return true;
  }
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expr as ts.PrefixUnaryExpression;
    if (unary.operator === SyntaxKind.MinusToken) {
      if (!floatValue(unary.operand, ctx, evalExpr, callExpression)) return false;
      floatNeg(RAX, ctx);
      return true;
    }
    if ((unary.operator === SyntaxKind.PlusPlusToken || unary.operator === SyntaxKind.MinusMinusToken) &&
        isFloatExpression(expr, ctx)) return evalExpr(RAX, expr, ctx);
    return false;
  }
  if (expr.kind === SyntaxKind.PostfixUnaryExpression) {
    const unary = expr as ts.PostfixUnaryExpression;
    if ((unary.operator === SyntaxKind.PlusPlusToken || unary.operator === SyntaxKind.MinusMinusToken) &&
        isFloatExpression(expr, ctx)) return evalExpr(RAX, expr, ctx);
    return false;
  }
  if (expr.kind === SyntaxKind.PropertyAccessExpression) {
    if (!isFloatExpression(expr, ctx) || !evalExpr(RAX, expr, ctx)) return false;
    return true;
  }
  if (expr.kind === SyntaxKind.CallExpression) {
    const result = callExpression(expr as ts.CallExpression, ctx, evalExpr);
    if (result === undefined) return false;
    if (isFloatExpression(expr, ctx)) {
      if (result !== RAX) movReg(RAX, result, ctx);
    } else {
      cvtsi2sd(XMM0, result, ctx);
      movQRegFromXmm(RAX, XMM0, ctx);
    }
    return true;
  }
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const op = binary.operatorToken.kind;
    const floatOp = op === SyntaxKind.PlusToken ? SyntaxKind.PlusToken :
      op === SyntaxKind.MinusToken ? SyntaxKind.MinusToken :
      op === SyntaxKind.AsteriskToken ? SyntaxKind.AsteriskToken :
      op === SyntaxKind.SlashToken ? SyntaxKind.SlashToken : undefined;
    if (!floatOp || !floatValue(binary.left, ctx, evalExpr, callExpression)) return false;
    pushAlignedFloatTemporary(ctx);
    if (!floatValue(binary.right, ctx, evalExpr, callExpression)) {
      popAlignedFloatTemporary(ctx);
      return false;
    }
    movQXmmFromReg(XMM1, RAX, ctx);
    popAlignedFloatTemporary(ctx);
    movReg(RAX, R10, ctx);
    movQXmmFromReg(XMM0, RAX, ctx);
    floatBinary(floatOp, XMM0, XMM1, ctx);
    movQRegFromXmm(RAX, XMM0, ctx);
    return true;
  }
  // Integer-valued operations and plugin expressions can enter a float
  // operation too; evaluate them using the normal lowering, then convert.
  if (!evalExpr(RAX, expr, ctx)) return false;
  cvtsi2sd(XMM0, RAX, ctx);
  movQRegFromXmm(RAX, XMM0, ctx);
  return true;
}

/** Update a TypeScript-AST float expression by exactly one and return float64 bits in dest. */
export function floatExpressionStep(
  dest: number,
  expression: ts.Expression,
  increment: boolean,
  ctx: CompilerContext,
  evaluate: ExprLowerer,
  callExpression: CallExpressionLowerer,
): boolean {
  if (!isFloatExpression(expression, ctx)) return false;
  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!floatValue(expression, ctx, evaluate, callExpression)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return false;
  }
  movQXmmFromReg(XMM0, RAX, ctx);
  movFloatImm(RAX, 1, ctx);
  movQXmmFromReg(XMM1, RAX, ctx);
  floatBinary(increment ? SyntaxKind.PlusToken : SyntaxKind.MinusToken, XMM0, XMM1, ctx);
  movQRegFromXmm(dest, XMM0, ctx);
  return true;
}

export function floatAssignment(
  dest: number,
  op: BinOp,
  left: ts.Expression,
  right: ts.Expression,
  ctx: CompilerContext,
  evalFloat: (expr: ts.Expression, ctx: CompilerContext) => boolean,
): boolean {
  const floatOperator: FloatBinaryOp | undefined =
    op === BIN_ADD ? SyntaxKind.PlusToken :
    op === BIN_SUB ? SyntaxKind.MinusToken :
    op === BIN_MUL ? SyntaxKind.AsteriskToken :
    op === BIN_DIV ? SyntaxKind.SlashToken : undefined;
  if (floatOperator === undefined) return false;
  if (!evalFloat(left, ctx)) return false;
  pushAlignedFloatTemporary(ctx);
  if (!evalFloat(right, ctx)) {
    popAlignedFloatTemporary(ctx);
    return false;
  }
  movQXmmFromReg(XMM1, RAX, ctx);
  popAlignedFloatTemporary(ctx);
  movReg(RAX, R10, ctx);
  movQXmmFromReg(XMM0, RAX, ctx);
  floatBinary(floatOperator, XMM0, XMM1, ctx);
  movQRegFromXmm(dest, XMM0, ctx);
  return true;
}
