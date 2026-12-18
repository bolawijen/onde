import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { readIntern, readNameLocation } from "../name";
import { AST_FLAG_OPTIONAL_ACCESS, type AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { addImm, subImm, cmp, cmpJccFalse, jccFalse, jmp, movImm, movReg, movQXmmFromReg, movQRegFromXmm, floatBinary, loadElem, storeElem, movFloatImm, neg, floatNeg, patchJump, pushReg, popReg } from "./control-flow";
import { bitwiseNot32 } from "./bitwise";
import { CMP_NE } from "./ops";
import { tableObjectAccess } from "./eval-property-access";
import { objectAccess } from "./object";
import { PROP_FLOAT, PROP_NUMBER } from "./tables";

export interface UnaryExpressionCallbacks {
  evaluate: (dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => boolean;
  isFloat: (expression: ts.Expression, ctx: CompilerContext) => boolean;
  isFloatTable: (table: AstTable, index: number, ctx: CompilerContext) => boolean;
  evaluateFloat: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
  updateFloatName: (table: AstTable, index: number, increment: boolean, ctx: CompilerContext) => boolean;
  updateFloatExpression: (expression: ts.Expression, increment: boolean, ctx: CompilerContext) => boolean;
  isIntegerTable: (table: AstTable, index: number, ctx: CompilerContext) => boolean;
  updateName: (nameId: number, increment: boolean, ctx: CompilerContext) => boolean;
  updateProperty: (expression: ts.Expression, increment: boolean, ctx: CompilerContext) => boolean;
  updateTableProperty: (table: AstTable, index: number, increment: boolean, ctx: CompilerContext, evaluate: UnaryExpressionCallbacks["evaluate"]) => boolean;
}

function stableTableReceiver(table: AstTable, index: number): boolean {
  while (index !== -1 && (
    table.kinds[index] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[index] === SyntaxKind.AsExpression ||
    table.kinds[index] === SyntaxKind.NonNullExpression ||
    table.kinds[index] === SyntaxKind.SatisfiesExpression
  )) index = table.firstChildren[index];
  if (index === -1) return false;
  if (table.kinds[index] === SyntaxKind.Identifier ||
      table.kinds[index] === SyntaxKind.CallExpression) return true;
  if (table.kinds[index] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[index] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return false;
  return stableTableReceiver(table, table.firstChildren[index]);
}

function stableTableUpdateProperty(table: AstTable, index: number): boolean {
  if (table.kinds[index] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[index] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return false;
  return stableTableReceiver(table, table.firstChildren[index]);
}


function updateFloatPropertyValue(
  dest: number,
  access: { base: number; offset: number; slot: number },
  increment: boolean,
  prefix: boolean,
  ctx: CompilerContext,
): boolean {
  if (access.slot < 0 || dest === access.base || access.base === 0 ||
      ctx.objectPropValueTypes[access.slot] !== PROP_FLOAT) return false;
  const candidates = [11, 9, 8, 10, 1, 2];
  const updatedRegister = candidates.find(register =>
    register !== dest && register !== access.base);
  if (updatedRegister === undefined) return false;

  loadElem(0, access.base, access.offset, 8, false, ctx);
  movQXmmFromReg(0, 0, ctx);
  movFloatImm(updatedRegister, 1, ctx);
  movQXmmFromReg(1, updatedRegister, ctx);
  floatBinary(increment ? "add" : "sub", 0, 1, ctx);
  movQRegFromXmm(updatedRegister, 0, ctx);
  storeElem(access.base, access.offset, updatedRegister, 8, ctx);

  const previous = ctx.objectPropValues[access.slot];
  ctx.objectPropValues[access.slot] = typeof previous === "number"
    ? previous + (increment ? 1 : -1)
    : undefined;
  ctx.objectPropObjectIds[access.slot] = -1;
  ctx.objectPropValueTypes[access.slot] = PROP_FLOAT;
  movReg(dest, prefix ? updatedRegister : 0, ctx);
  return true;
}

function updateTablePropertyValue(
  dest: number, table: AstTable, index: number, increment: boolean, prefix: boolean,
  ctx: CompilerContext, evaluate: UnaryExpressionCallbacks["evaluate"],
): boolean {
  const access = tableObjectAccess(table, index, ctx, evaluate);
  if (!access || dest === access.base) return false;
  let scratchRegister = 11;
  if (scratchRegister === dest || scratchRegister === access.base) scratchRegister = 9;
  if (scratchRegister === dest || scratchRegister === access.base) scratchRegister = 8;
  if (scratchRegister === dest || scratchRegister === access.base) return false;

  // Resolve the receiver once. This matters for lvalues such as
  // identity(holder.child).value++, whose receiver call must not be repeated.
  loadElem(dest, access.base, access.offset, 8, false, ctx);
  movReg(scratchRegister, dest, ctx);
  if (increment) addImm(scratchRegister, 1, ctx);
  else subImm(scratchRegister, 1, ctx);
  storeElem(access.base, access.offset, scratchRegister, 8, ctx);
  if (access.slot >= 0) {
    // Preserve a compile-time integer only when the prior slot value proves
    // the updated value is still an exact safe integer. Unknown/dynamic slots
    // remain unclassified and cannot be incremented as raw integer bits.
    const previous = ctx.objectPropValues[access.slot];
    const updated = typeof previous === "number"
      ? previous + (increment ? 1 : -1)
      : undefined;
    ctx.objectPropValues[access.slot] =
      updated !== undefined && Number.isSafeInteger(updated) ? updated : undefined;
    ctx.objectPropObjectIds[access.slot] = -1;
    ctx.objectPropValueTypes[access.slot] = PROP_NUMBER;
  }
  if (prefix) movReg(dest, scratchRegister, ctx);
  return true;
}

function stableExpressionUpdateProperty(expression: ts.Expression): boolean {
  if (expression.kind !== SyntaxKind.PropertyAccessExpression) return false;
  const property = expression as ts.PropertyAccessExpression;
  if (property.questionDotToken) return false;
  const receiver = property.expression;
  return receiver.kind === SyntaxKind.Identifier || stableExpressionUpdateProperty(receiver);
}

function updateExpressionValue(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  increment: boolean,
  prefix: boolean,
  callbacks: UnaryExpressionCallbacks,
  update: () => boolean,
): boolean {
  // Preserve the pre-update value across the store/update helper. Postfix
  // leaves it in dest; prefix adjusts that saved value to the new value.
  if (!callbacks.evaluate(dest, expression, ctx, index)) return false;
  pushReg(dest, ctx);
  const updated = update();
  popReg(dest, ctx);
  if (!updated) return false;
  if (prefix) {
    if (increment) addImm(dest, 1, ctx);
    else subImm(dest, 1, ctx);
  }
  return true;
}

export function unaryExpression(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  callbacks: UnaryExpressionCallbacks,
): boolean {
  const table = index >= 0 ? expression as AstTable : undefined;
  const kind = table ? table.kinds[index] : (expression as ts.Expression).kind;
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    if (table) {
      const operand = table.firstChildren[index];
      const operator = table.operatorKinds[index];
      if (operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) {
        const increment = operator === SyntaxKind.PlusPlusToken;
        if (table.kinds[operand] === SyntaxKind.Identifier) {
          const nameId = readIntern(astText(table, operand), ctx);
          if (!readNameLocation(nameId, ctx)) return false;
          if (ctx.floatVars[nameId] === 1) {
            if (!callbacks.updateFloatName(table, operand, increment, ctx)) return false;
            return callbacks.evaluateFloat(dest, table, ctx, operand);
          }
          return updateExpressionValue(dest, table, ctx, operand, increment, true, callbacks,
            () => callbacks.updateName(nameId, increment, ctx));
        }
        if (stableTableUpdateProperty(table, operand)) {
          const access = tableObjectAccess(table, operand, ctx, callbacks.evaluate);
          if (!access) return false;
          if (access.slot >= 0 && ctx.objectPropValueTypes[access.slot] === PROP_FLOAT)
            return updateFloatPropertyValue(dest, access, increment, true, ctx);
          if (!callbacks.isIntegerTable(table, operand, ctx)) return false;
          return updateTablePropertyValue(dest, table, operand, increment, true, ctx, callbacks.evaluate);
        }
        return false;
      }
      if (operator === SyntaxKind.TildeToken) {
        if (!callbacks.evaluate(dest, table, ctx, operand)) return false;
        bitwiseNot32(dest, ctx);
        return true;
      }
      if (operator === SyntaxKind.ExclamationToken) {
        if (!callbacks.evaluate(dest, table, ctx, operand)) return false;
        cmp({ reg: dest }, { imm: 0 }, ctx);
        const falsy = jccFalse(cmpJccFalse(CMP_NE), ctx);
        movImm(dest, 0, ctx);
        const done = jmp(ctx);
        patchJump(falsy, ctx.instructs.length, ctx);
        movImm(dest, 1, ctx);
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      if (operator !== SyntaxKind.MinusToken) return false;
      if (table.kinds[operand] === SyntaxKind.NumericLiteral) {
        const value = -Number(astText(table, operand).replace(/_/g, ""));
        if (Number.isSafeInteger(value) && !Object.is(value, -0)) {
          movImm(dest, value, ctx);
          return true;
        }
        movFloatImm(dest, value, ctx);
        return true;
      }
      if (callbacks.isFloatTable(table, operand, ctx)) {
        if (!callbacks.evaluateFloat(dest, table, ctx, operand)) return false;
        floatNeg(dest, ctx);
        return true;
      }
      if (callbacks.evaluate(dest, table, ctx, operand)) {
        neg(dest, ctx);
        return true;
      }
      return false;
    }
    const unary = expression as ts.PrefixUnaryExpression;
    if (unary.operator === SyntaxKind.PlusPlusToken || unary.operator === SyntaxKind.MinusMinusToken) {
      const increment = unary.operator === SyntaxKind.PlusPlusToken;
      if (unary.operand.kind === SyntaxKind.Identifier) {
        const nameId = readIntern(identifierText(unary.operand as ts.Identifier), ctx);
        if (!readNameLocation(nameId, ctx)) return false;
        if (callbacks.isFloat(unary.operand, ctx)) {
          if (!callbacks.updateFloatExpression(unary.operand, increment, ctx)) return false;
          return callbacks.evaluate(dest, unary.operand, ctx);
        }
        return updateExpressionValue(dest, unary.operand, ctx, -1, increment, true, callbacks,
          () => callbacks.updateName(nameId, increment, ctx));
      }
      if (stableExpressionUpdateProperty(unary.operand)) {
        const access = objectAccess(unary.operand, ctx);
        if (!access || access.slot < 0) return false;
        if (ctx.objectPropValueTypes[access.slot] === PROP_FLOAT)
          return updateFloatPropertyValue(dest, access, increment, true, ctx);
        const previous = ctx.objectPropValues[access.slot];
        if (typeof previous !== "number" || !Number.isSafeInteger(previous) ||
            ctx.objectPropValueTypes[access.slot] !== PROP_NUMBER) return false;
        return updateExpressionValue(dest, unary.operand, ctx, -1, increment, true, callbacks,
          () => callbacks.updateProperty(unary.operand, increment, ctx));
      }
      return false;
    }
    if (unary.operator === SyntaxKind.MinusToken) {
      const literal = unary.operand.kind === SyntaxKind.NumericLiteral
        ? Number((unary.operand as ts.NumericLiteral).text.replace(/_/g, "")) : undefined;
      if (literal !== undefined && (!Number.isSafeInteger(literal) || Object.is(literal, 0))) {
        movFloatImm(dest, literal, ctx);
        floatNeg(dest, ctx);
        return true;
      }
      if (callbacks.isFloat(unary.operand, ctx) && callbacks.evaluate(dest, unary.operand, ctx)) {
        floatNeg(dest, ctx);
        return true;
      }
      if (callbacks.evaluate(dest, unary.operand, ctx)) {
        neg(dest, ctx);
        return true;
      }
    }
    return false;
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    if (!table) {
      const unary = expression as ts.PostfixUnaryExpression;
      if (unary.operator !== SyntaxKind.PlusPlusToken && unary.operator !== SyntaxKind.MinusMinusToken)
        return false;
      const increment = unary.operator === SyntaxKind.PlusPlusToken;
      if (unary.operand.kind === SyntaxKind.Identifier) {
        const nameId = readIntern(identifierText(unary.operand as ts.Identifier), ctx);
        if (!readNameLocation(nameId, ctx)) return false;
        if (callbacks.isFloat(unary.operand, ctx)) {
          if (!callbacks.evaluate(dest, unary.operand, ctx)) return false;
          pushReg(dest, ctx);
          const updated = callbacks.updateFloatExpression(unary.operand, increment, ctx);
          popReg(dest, ctx);
          return updated;
        }
        return updateExpressionValue(dest, unary.operand, ctx, -1, increment, false, callbacks,
          () => callbacks.updateName(nameId, increment, ctx));
      }
      if (stableExpressionUpdateProperty(unary.operand)) {
        const access = objectAccess(unary.operand, ctx);
        if (!access || access.slot < 0) return false;
        if (ctx.objectPropValueTypes[access.slot] === PROP_FLOAT)
          return updateFloatPropertyValue(dest, access, increment, false, ctx);
        const previous = ctx.objectPropValues[access.slot];
        if (typeof previous !== "number" || !Number.isSafeInteger(previous) ||
            ctx.objectPropValueTypes[access.slot] !== PROP_NUMBER) return false;
        return updateExpressionValue(dest, unary.operand, ctx, -1, increment, false, callbacks,
          () => callbacks.updateProperty(unary.operand, increment, ctx));
      }
      return false;
    }
    const operand = table.firstChildren[index];
    const operator = table.operatorKinds[index];
    if (operator !== SyntaxKind.PlusPlusToken && operator !== SyntaxKind.MinusMinusToken) return false;
    const increment = operator === SyntaxKind.PlusPlusToken;
    if (table.kinds[operand] === SyntaxKind.Identifier) {
      const nameId = readIntern(astText(table, operand), ctx);
      if (!readNameLocation(nameId, ctx)) return false;
      if (ctx.floatVars[nameId] === 1) {
        if (!callbacks.evaluateFloat(dest, table, ctx, operand)) return false;
        pushReg(dest, ctx);
        const updated = callbacks.updateFloatName(table, operand, increment, ctx);
        popReg(dest, ctx);
        return updated;
      }
      return updateExpressionValue(dest, table, ctx, operand, increment, false, callbacks,
        () => callbacks.updateName(nameId, increment, ctx));
    }
    if (stableTableUpdateProperty(table, operand)) {
      const access = tableObjectAccess(table, operand, ctx, callbacks.evaluate);
      if (!access) return false;
      if (access.slot >= 0 && ctx.objectPropValueTypes[access.slot] === PROP_FLOAT)
        return updateFloatPropertyValue(dest, access, increment, false, ctx);
      if (!callbacks.isIntegerTable(table, operand, ctx)) return false;
      return updateTablePropertyValue(dest, table, operand, increment, false, ctx, callbacks.evaluate);
    }
  }
  return false;
}
