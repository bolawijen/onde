import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameId, readNameLocation, readNumericConstant } from "../name";
import {
  loadElem, loadElemIndexed, movReg, popReg, pushReg, storeElem, storeElemImm,
  storeElemIndexed,
} from "./control-flow";
import { allocArray, bufferSize, bufferSigned, evalString, numericLiteral, stringAddr } from "./tables";
import { loadNameLocation } from "./local-storage";
import { canLowerElementIndex, lowerElementIndex } from "./eval-element-access";

const RAX = 0;
const R10 = 10;
const R11 = 11;
type expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

function arrayBaseRegister(name: string, base: number, ctx: CompilerContext): number {
  const location = readNameLocation(readIntern(name, ctx), ctx);
  if (location?.kind === "local" || location?.kind === "global" && location.register === undefined) {
    loadNameLocation(8, location, ctx.functionFrame ?? undefined, ctx);
    return 8;
  }
  return base;
}

function storeArrayElement(
  name: string, base: number, index: number, element: ts.Expression, ctx: CompilerContext, expr: expr,
): boolean {
  if (numericLiteral(element) !== undefined) {
    storeElemImm(arrayBaseRegister(name, base, ctx), index * 8, numericLiteral(element) as number, 8, ctx);
    return true;
  }
  if (evalString(element, ctx) !== null) {
    stringAddr(RAX, evalString(element, ctx) as string, ctx);
    storeElem(arrayBaseRegister(name, base, ctx), index * 8, RAX, 8, ctx);
    return true;
  }
  if (!expr(RAX, element, ctx)) return false;
  storeElem(arrayBaseRegister(name, base, ctx), index * 8, RAX, 8, ctx);
  return true;
}

export function initializeArray(name: string, elements: readonly ts.Expression[], ctx: CompilerContext, expr: expr): boolean {
  if (elements.some((element) => element.kind === SyntaxKind.OmittedExpression)) return false;
  const base = allocArray(name, elements.length, ctx);
  if (base === undefined) return false;
  for (let i = 0; i < elements.length; i++)
    if (!storeArrayElement(name, base, i, elements[i], ctx, expr)) return false;
  return true;
}

function bufferBaseRegister(name: string, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(readIntern(name, ctx), ctx);
  if (location?.kind === "global" && location.register !== undefined) return location.register;
  if (location) {
    loadNameLocation(8, location, ctx.functionFrame ?? undefined, ctx);
    return 8;
  }
  return readNameId(readIntern(name, ctx), ctx);
}

function bufferIndexRegister(indexExpr: any, ctx: CompilerContext): number | undefined {
  const id = readIntern(identifierText(indexExpr as ts.Identifier), ctx);
  const location = readNameLocation(id, ctx);
  if (location) {
    loadNameLocation(R10, location, ctx.functionFrame ?? undefined, ctx);
    return R10;
  }
  return readNameId(id, ctx);
}

export function bufferLoad(dest: number, name: any, indexExpr: any, buf: number, ctx: CompilerContext): boolean {
  const literalIndex = numericLiteral(indexExpr);
  const constantIndex = literalIndex === undefined && indexExpr?.kind === SyntaxKind.Identifier
    ? readNumericConstant(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx)
    : undefined;
  const fixedIndex = literalIndex ?? constantIndex;
  if (fixedIndex !== undefined && !Number.isSafeInteger(fixedIndex)) return false;

  const baseId = readIntern(name, ctx);
  const baseLocation = readNameLocation(baseId, ctx);
  const baseRegister = baseLocation?.kind === "global" && baseLocation.register !== undefined
    ? baseLocation.register
    : baseLocation ? 8 : readNameId(baseId, ctx);
  if (baseRegister === undefined || dest === baseRegister) return false;

  const size = bufferSize(buf, ctx);
  const byteOffset = fixedIndex === undefined ? undefined : fixedIndex * size;
  if (byteOffset !== undefined && (!Number.isSafeInteger(byteOffset) || byteOffset < -0x80000000 || byteOffset > 0x7fffffff)) return false;
  if (byteOffset === undefined && !canLowerElementIndex(indexExpr, ctx)) return false;

  name = bufferBaseRegister(name, ctx);
  if (name === undefined) return false;
  const signed = bufferSigned(buf, ctx);
  if (byteOffset !== undefined) {
    loadElem(dest, name, byteOffset, size, signed, ctx);
    return true;
  }

  // Keep the base alive while evaluating a compound index. The index
  // evaluator uses scratch registers, so reserve the base and destination.
  const indexReg = [R10, R11, 8].find((reg) => reg !== dest && reg !== name);
  if (indexReg === undefined) return false;
  pushReg(name, ctx);
  lowerElementIndex(indexReg, indexExpr, ctx, name);
  popReg(name, ctx);
  loadElemIndexed(dest, name, indexReg, size, signed, ctx);
  return true;
}

function bufferStoreValueRegister(valueExpr: any, ctx: CompilerContext, expr: expr): number | undefined {
  if (valueExpr.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(valueExpr as ts.Identifier), ctx);
    const location = readNameLocation(id, ctx);
    if (location) {
      loadNameLocation(RAX, location, ctx.functionFrame ?? undefined, ctx);
      return RAX;
    }
    const legacy = readNameId(id, ctx);
    if (legacy !== undefined) return legacy;
  }
  return expr(RAX, valueExpr, ctx) ? RAX : undefined;
}


function canLowerBufferModuloDivisor(indexExpr: any, ctx: CompilerContext): boolean {
  const literal = numericLiteral(indexExpr);
  if (literal !== undefined) return Number.isSafeInteger(literal) && literal !== 0 && literal !== -1;
  if (indexExpr?.kind === SyntaxKind.Identifier) {
    const value = readNumericConstant(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx);
    return value !== undefined && Number.isSafeInteger(value) && value !== 0 && value !== -1;
  }
  if (indexExpr?.kind === SyntaxKind.ParenthesizedExpression)
    return canLowerBufferModuloDivisor(indexExpr.expression, ctx);
  if (indexExpr?.kind === SyntaxKind.PrefixUnaryExpression &&
      (indexExpr.operator === SyntaxKind.PlusToken || indexExpr.operator === SyntaxKind.MinusToken))
    return canLowerBufferModuloDivisor(indexExpr.operand, ctx);
  return false;
}

function canLowerBufferIndex(indexExpr: any, ctx: CompilerContext): boolean {
  if (numericLiteral(indexExpr) !== undefined) return true;
  if (indexExpr && canLowerElementIndex(indexExpr, ctx)) return true;
  if (!indexExpr) return false;
  if (indexExpr.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(indexExpr as ts.Identifier), ctx);
    return id >= 0 && !ctx.floatVars[id] &&
      (readNameLocation(id, ctx) !== undefined || readNameId(id, ctx) !== undefined);
  }
  if (indexExpr.kind === SyntaxKind.ParenthesizedExpression)
    return canLowerBufferIndex(indexExpr.expression, ctx);
  if (indexExpr.kind === SyntaxKind.PrefixUnaryExpression) {
    return (indexExpr.operator === SyntaxKind.PlusToken || indexExpr.operator === SyntaxKind.MinusToken) &&
      canLowerBufferIndex(indexExpr.operand, ctx);
  }
  if (indexExpr.kind === SyntaxKind.BinaryExpression) {
    const operator = indexExpr.operatorToken.kind;
    return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
      operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.PercentToken) &&
      (operator !== SyntaxKind.PercentToken || canLowerBufferModuloDivisor(indexExpr.right, ctx)) &&
      canLowerBufferIndex(indexExpr.left, ctx) && canLowerBufferIndex(indexExpr.right, ctx);
  }
  return false;
}

export function bufferStore(name: any, indexExpr: any, valueExpr: any, buf: number, ctx: CompilerContext, expr: expr): boolean {
  // Validate before resolving the base: loading a local array base may emit code.
  if (!canLowerBufferIndex(indexExpr, ctx)) return false;
  const fixedIndex = numericLiteral(indexExpr);
  if (fixedIndex !== undefined) {
    const byteOffset = fixedIndex * bufferSize(buf, ctx);
    if (!Number.isSafeInteger(fixedIndex) || !Number.isSafeInteger(byteOffset) ||
      byteOffset < -0x80000000 || byteOffset > 0x7fffffff) return false;
  }
  name = bufferBaseRegister(name, ctx);
  if (name === undefined) return false;
  buf = bufferSize(buf, ctx);
  if (numericLiteral(indexExpr) !== undefined) {
    const slot = numericLiteral(indexExpr) as number;
    const literalValue = numericLiteral(valueExpr);
    if (literalValue !== undefined) {
      storeElemImm(name, slot * buf, literalValue, buf, ctx);
      return true;
    }
    const valueReg = bufferStoreValueRegister(valueExpr, ctx, expr);
    if (valueReg === undefined) return false;
    storeElem(name, slot * buf, valueReg, buf, ctx);
    return true;
  }
  // Preserve JavaScript's index-before-value evaluation order and keep the
  // computed index live even if RHS lowering reuses its scratch registers.
  const indexReg = name === R10 ? R11 : R10;
  pushReg(name, ctx);
  lowerElementIndex(indexReg, indexExpr, ctx);
  pushReg(indexReg, ctx);
  const valueReg = bufferStoreValueRegister(valueExpr, ctx, expr);
  if (valueReg === undefined) {
    popReg(indexReg, ctx);
    popReg(name, ctx);
    return false;
  }
  if (valueReg !== RAX) movReg(RAX, valueReg, ctx);
  popReg(indexReg, ctx);
  popReg(name, ctx);
  storeElemIndexed(name, indexReg, RAX, buf, ctx);
  return true;
}
