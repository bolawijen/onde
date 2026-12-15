import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameId, readNameLocation } from "../name";
import {
  loadElem, loadElemIndexed, movReg, storeElem, storeElemImm,
  storeElemIndexed,
} from "./control-flow";
import { allocArray, bufferSize, bufferSigned, evalString, numericLiteral, stringAddr } from "./tables";
import { loadNameLocation } from "./local-storage";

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
  name = bufferBaseRegister(name, ctx);
  if (name === undefined) return false;
  buf = bufferSize(buf, ctx);
  if (numericLiteral(indexExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    loadElem(dest, name, indexExpr * buf, buf, bufferSigned(buf, ctx), ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  indexExpr = bufferIndexRegister(indexExpr, ctx);
  if (indexExpr === undefined || dest === name) return false;
  if (dest === R10) {
    movReg(R11, indexExpr, ctx);
    loadElemIndexed(dest, name, R11, buf, bufferSigned(buf, ctx), ctx);
  } else {
    movReg(R10, indexExpr, ctx);
    loadElemIndexed(dest, name, R10, buf, bufferSigned(buf, ctx), ctx);
  }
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

export function bufferStore(name: any, indexExpr: any, valueExpr: any, buf: number, ctx: CompilerContext, expr: expr): boolean {
  name = bufferBaseRegister(name, ctx);
  if (name === undefined) return false;
  buf = bufferSize(buf, ctx);
  // Reject unsupported index forms before lowering the value expression: a failed
  // store must not leave unrelated RHS instructions in the output stream.
  if (numericLiteral(indexExpr) === undefined) {
    if (indexExpr.kind !== SyntaxKind.Identifier) return false;
    const indexId = readIntern(identifierText(indexExpr as ts.Identifier), ctx);
    if (readNameLocation(indexId, ctx) === undefined && readNameId(indexId, ctx) === undefined) return false;
  }
  if (numericLiteral(indexExpr) !== undefined && numericLiteral(valueExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    valueExpr = numericLiteral(valueExpr);
    storeElemImm(name, indexExpr * buf, valueExpr, buf, ctx);
    return true;
  }
  valueExpr = bufferStoreValueRegister(valueExpr, ctx, expr);
  if (valueExpr === undefined) return false;
  if (numericLiteral(indexExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    storeElem(name, indexExpr * buf, valueExpr, buf, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  indexExpr = bufferIndexRegister(indexExpr, ctx);
  if (indexExpr === undefined) return false;
  if (valueExpr === R10) {
    movReg(R11, indexExpr, ctx);
    storeElemIndexed(name, R11, valueExpr, buf, ctx);
  } else {
    movReg(R10, indexExpr, ctx);
    storeElemIndexed(name, R10, valueExpr, buf, ctx);
  }
  return true;
}
