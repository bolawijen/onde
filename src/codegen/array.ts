import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { CompilerContext } from "./context";
import { readIntern } from "../name";
import { readNameId } from "../name";
import {
  loadElem, loadElemIndexed, movReg, storeElem, storeElemImm,
  storeElemIndexed,
} from "./control-flow";
import { allocArray, bufferSize, bufferSigned, evalString, numericLiteral, stringAddr } from "./tables";

const ARRAY_RAX = 0;
const ARRAY_R10 = 10;
const ARRAY_R11 = 11;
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
      stringAddr(ARRAY_RAX, string, ctx);
      storeElem(base, i * 8, ARRAY_RAX, 8, ctx);
    } else if (expr(ARRAY_RAX, element, ctx)) storeElem(base, i * 8, ARRAY_RAX, 8, ctx);
  }
  return true;
}

export function bufferLoad(dest: number, name: string, indexExpr: ts.Expression, buf: number, ctx: CompilerContext): boolean {
  const base = readNameId(readIntern(name, ctx), ctx);
  if (base === undefined) return false;
  const size = bufferSize(buf, ctx);
  const signed = bufferSigned(buf, ctx);
  const index = numericLiteral(indexExpr);
  if (index !== undefined) {
    loadElem(dest, base, index * size, size, signed, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern(identifierText(indexExpr as ts.Identifier), ctx));
  if (ireg === undefined || dest === base) return false;
  const idx = dest === ARRAY_R10 ? ARRAY_R11 : ARRAY_R10;
  movReg(idx, ireg, ctx);
  loadElemIndexed(dest, base, idx, size, signed, ctx);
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
    if (!expr(ARRAY_RAX, valueExpr, ctx)) return false;
    vreg = ARRAY_RAX;
  }
  if (index !== undefined) {
    storeElem(base, index * size, vreg, size, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx);
  if (ireg === undefined) return false;
  const idx = vreg === ARRAY_R10 ? ARRAY_R11 : ARRAY_R10;
  movReg(idx, ireg, ctx);
  storeElemIndexed(base, idx, vreg, size, ctx);
  return true;
}
