import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { CompilerContext } from "./context";
import { readIntern } from "../name";
import { readNameId } from "../name";
import {
  LoadElem, LoadElemIndexed, MovReg, StoreElem, StoreElemImm,
  StoreElemIndexed,
} from "./control-flow";
import { allocArray, bufferSize, bufferSigned, evalString, numericLiteral, StringAddr } from "./tables";

const RAX = 0;
const R10 = 10;
const R11 = 11;
type Expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

export function initializeArray(name: string, elements: readonly ts.Expression[], ctx: CompilerContext, Expr: Expr): boolean {
  if (elements.some((element) => element.kind === SyntaxKind.OmittedExpression)) return false;
  const base = allocArray(name, elements.length, ctx);
  if (base === undefined) return false;
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    const imm = numericLiteral(element);
    const string = evalString(element, ctx);
    if (imm !== undefined) StoreElemImm(base, i * 8, imm, 8, ctx);
    else if (string !== null) {
      StringAddr(RAX, string, ctx);
      StoreElem(base, i * 8, RAX, 8, ctx);
    } else if (Expr(RAX, element, ctx)) StoreElem(base, i * 8, RAX, 8, ctx);
  }
  return true;
}

export function BufferLoad(dest: number, name: string, indexExpr: ts.Expression, buf: number, ctx: CompilerContext): boolean {
  const base = readNameId(readIntern(name, ctx), ctx);
  if (base === undefined) return false;
  const size = bufferSize(buf, ctx);
  const signed = bufferSigned(buf, ctx);
  const index = numericLiteral(indexExpr);
  if (index !== undefined) {
    LoadElem(dest, base, index * size, size, signed, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern((indexExpr as ts.Identifier).text, ctx), ctx);
  if (ireg === undefined || dest === base) return false;
  const idx = dest === R10 ? R11 : R10;
  MovReg(idx, ireg, ctx);
  LoadElemIndexed(dest, base, idx, size, signed, ctx);
  return true;
}

export function BufferStore(name: string, indexExpr: ts.Expression, valueExpr: ts.Expression, buf: number, ctx: CompilerContext, Expr: Expr): boolean {
  const base = readNameId(readIntern(name, ctx), ctx);
  if (base === undefined) return false;
  const size = bufferSize(buf, ctx);
  const index = numericLiteral(indexExpr);
  const value = numericLiteral(valueExpr);
  if (index !== undefined && value !== undefined) {
    StoreElemImm(base, index * size, value, size, ctx);
    return true;
  }
  let vreg: number | undefined;
  if (valueExpr.kind === SyntaxKind.Identifier) vreg = readNameId(readIntern((valueExpr as ts.Identifier).text, ctx), ctx);
  if (vreg === undefined) {
    if (!Expr(RAX, valueExpr, ctx)) return false;
    vreg = RAX;
  }
  if (index !== undefined) {
    StoreElem(base, index * size, vreg, size, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern((indexExpr as ts.Identifier).text, ctx), ctx);
  if (ireg === undefined) return false;
  const idx = vreg === R10 ? R11 : R10;
  MovReg(idx, ireg, ctx);
  StoreElemIndexed(base, idx, vreg, size, ctx);
  return true;
}
