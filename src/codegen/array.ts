import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameLocation } from "../name";
import { readNameId } from "../name";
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
  if (location?.kind === "global" && location.register === undefined) {
    loadNameLocation(8, location, undefined, ctx);
    return 8;
  }
  return base;
}

export function initializeArray(name: string, elements: readonly ts.Expression[], ctx: CompilerContext, expr: expr): boolean {
  if (elements.some((element) => element.kind === SyntaxKind.OmittedExpression)) return false;
  const base = allocArray(name, elements.length, ctx);
  if (base === undefined) return false;
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    const imm = numericLiteral(element);
    const string = evalString(element, ctx);
    if (imm !== undefined) storeElem(arrayBaseRegister(name, base, ctx), i * 8, imm, 8, ctx);
    else if (string !== null) {
      stringAddr(RAX, string, ctx);
      storeElem(arrayBaseRegister(name, base, ctx), i * 8, RAX, 8, ctx);
    } else if (expr(RAX, element, ctx)) storeElem(arrayBaseRegister(name, base, ctx), i * 8, RAX, 8, ctx);
  }
  return true;
}

function bufferBaseRegister(name: string, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(readIntern(name, ctx), ctx);
  if (location?.kind === "global") {
    if (location.register !== undefined) return location.register;
    loadNameLocation(8, location, undefined, ctx);
    return 8;
  }
  return readNameId(readIntern(name, ctx), ctx);
}

function bufferIndexRegister(indexExpr: any, ctx: CompilerContext): number | undefined {
  const id = readIntern(identifierText(indexExpr as ts.Identifier), ctx);
  const location = readNameLocation(id, ctx);
  if (location?.kind === "global") {
    loadNameLocation(R10, location, undefined, ctx);
    return R10;
  }
  return readNameId(id, ctx);
}

export function bufferLoad(dest: number, name: any, indexExpr: any, buf: number, ctx: CompilerContext): boolean {
  const base = bufferBaseRegister(name, ctx);
  if (base === undefined) return false;
  const signed = bufferSigned(buf, ctx);
  buf = bufferSize(buf, ctx);
  if (numericLiteral(indexExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    loadElem(dest, base, indexExpr * buf, buf, signed, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  indexExpr = bufferIndexRegister(indexExpr, ctx);
  if (indexExpr === undefined || dest === base) return false;
  if (dest === R10) {
    movReg(R11, indexExpr, ctx);
    loadElemIndexed(dest, base, R11, buf, signed, ctx);
  } else {
    movReg(R10, indexExpr, ctx);
    loadElemIndexed(dest, base, R10, buf, signed, ctx);
  }
  return true;
}

function bufferStoreValueRegister(valueExpr: any, ctx: CompilerContext, expr: expr): number | undefined {
  if (valueExpr.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(valueExpr as ts.Identifier), ctx);
    const location = readNameLocation(id, ctx);
    if (location?.kind === "global") {
      loadNameLocation(RAX, location, undefined, ctx);
      return RAX;
    }
    const reg = readNameId(id, ctx);
    if (reg !== undefined) return reg;
  }
  return expr(RAX, valueExpr, ctx) ? RAX : undefined;
}

export function bufferStore(name: any, indexExpr: any, valueExpr: any, buf: number, ctx: CompilerContext, expr: expr): boolean {
  const base = bufferBaseRegister(name, ctx);
  if (base === undefined) return false;
  buf = bufferSize(buf, ctx);
  if (numericLiteral(indexExpr) !== undefined && numericLiteral(valueExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    valueExpr = numericLiteral(valueExpr);
    storeElemImm(base, indexExpr * buf, valueExpr, buf, ctx);
    return true;
  }
  valueExpr = bufferStoreValueRegister(valueExpr, ctx, expr);
  if (valueExpr === undefined) return false;
  if (numericLiteral(indexExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    storeElem(base, indexExpr * buf, valueExpr, buf, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  indexExpr = bufferIndexRegister(indexExpr, ctx);
  if (indexExpr === undefined) return false;
  if (valueExpr === R10) {
    movReg(R11, indexExpr, ctx);
    storeElemIndexed(base, R11, valueExpr, buf, ctx);
  } else {
    movReg(R10, indexExpr, ctx);
    storeElemIndexed(base, R10, valueExpr, buf, ctx);
  }
  return true;
}
