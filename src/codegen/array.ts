import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern } from "../name";
import { readNameId } from "../name";
import {
  loadElem, loadElemIndexed, movReg, storeElem, storeElemImm,
  storeElemIndexed,
} from "./control-flow";
import { allocArray, bufferSize, bufferSigned, evalString, numericLiteral, stringAddr } from "./tables";

const RAX = 0;
const R10 = 10;
const R11 = 11;
type expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

export function initializeArray(name: string, elements: readonly ts.Expression[], ctx: CompilerContext, expr: expr): boolean {
  if (elements.some((element) => element.kind === SyntaxKind.OmittedExpression)) return false;
  const base = allocArray(name, elements.length, ctx);
  if (base === undefined) return false;
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    const imm = numericLiteral(element);
    const string = evalString(element, ctx);
    if (imm !== undefined) storeElemImm(base, i * 8, imm, 8, ctx);
    else if (string !== null) {
      stringAddr(RAX, string, ctx);
      storeElem(base, i * 8, RAX, 8, ctx);
    } else if (expr(RAX, element, ctx)) storeElem(base, i * 8, RAX, 8, ctx);
  }
  return true;
}

export function bufferLoad(dest: number, name: any, indexExpr: any, buf: number, ctx: CompilerContext): boolean {
  name = readNameId(readIntern(name, ctx), ctx);
  if (name === undefined) return false;
  const signed = bufferSigned(buf, ctx);
  buf = bufferSize(buf, ctx);
  if (numericLiteral(indexExpr) !== undefined) {
    indexExpr = numericLiteral(indexExpr);
    loadElem(dest, name, indexExpr * buf, buf, signed, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  indexExpr = readNameId(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx);
  if (indexExpr === undefined || dest === name) return false;
  movReg(dest === R10 ? R11 : R10, indexExpr, ctx);
  loadElemIndexed(dest, name, dest === R10 ? R11 : R10, buf, signed, ctx);
  return true;
}

export function bufferStore(name: string, indexExpr: ts.Expression, valueExpr: ts.Expression, buf: number, ctx: CompilerContext, expr: expr): boolean {
  const base = readNameId(readIntern(name, ctx), ctx);
  if (base === undefined) return false;
  const size = bufferSize(buf, ctx);
  const index = numericLiteral(indexExpr);
  const value = numericLiteral(valueExpr);
  if (index !== undefined && value !== undefined) {
    storeElemImm(base, index * size, value, size, ctx);
    return true;
  }
  let vreg: number | undefined;
  if (valueExpr.kind === SyntaxKind.Identifier) vreg = readNameId(readIntern(identifierText(valueExpr as ts.Identifier), ctx), ctx);
  if (vreg === undefined) {
    if (!expr(RAX, valueExpr, ctx)) return false;
    vreg = RAX;
  }
  if (index !== undefined) {
    storeElem(base, index * size, vreg, size, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx);
  if (ireg === undefined) return false;
  const idx = vreg === R10 ? R11 : R10;
  movReg(idx, ireg, ctx);
  storeElemIndexed(base, idx, vreg, size, ctx);
  return true;
}
