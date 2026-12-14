import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { CompilerContext } from "./context";
import { readArgCount, readArgString } from "./args";
import { readIntern, writeIntern } from "../name";
import { readNameId } from "../name";
import { cmpJccFalse, addImm, cmp, cmpByteIndexedImm, jccFalse, jmp, loadByteIndexed, movImm, movReg, patchJump } from "./control-flow";
import { CmpOp } from "./ops";
import { stringAddr, evalString, numericLiteral } from "./tables";

const STRING_R10 = 10;
const STRING_R11 = 11;

// Concatenate compile-time strings without allocating a runtime stack buffer.
export function concat(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 2)
    throw new TypeError("string.concat requires exactly two compile-time string arguments");
  const left = readArgString(args, 0, ctx);
  const right = readArgString(args, 1, ctx);
  if (left === undefined || right === undefined)
    throw new TypeError("string.concat arguments must be compile-time strings");
  stringAddr(0, left + right, ctx);
  return 0;
}

export function stringChar(dest: number, value: string, indexExpr: ts.Expression, ctx: CompilerContext): boolean {
  const chars = [...value];
  const index = numericLiteral(indexExpr);
  if (index !== undefined) {
    if (index < 0 || index >= chars.length) return false;
    movImm(dest, chars[index].codePointAt(0)!, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx);
  if (ireg === undefined || dest === STRING_R10 || dest === STRING_R11) return false;
  stringAddr(STRING_R11, value, ctx);
  movReg(STRING_R10, ireg, ctx);
  loadByteIndexed(dest, STRING_R11, STRING_R10, ctx);
  return true;
}

export function char(dest: number, value: string, indexExpr: ts.Expression, ctx: CompilerContext): boolean {
  const chars = [...value];
  const index = numericLiteral(indexExpr);
  if (index !== undefined) {
    if (index < 0 || index >= chars.length) return false;
    movImm(dest, chars[index].codePointAt(0)!, ctx);
    return true;
  }
  if (indexExpr.kind !== SyntaxKind.Identifier) return false;
  const ireg = readNameId(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx);
  if (ireg === undefined || dest === STRING_R10 || dest === STRING_R11) return false;
  stringAddr(STRING_R11, value, ctx);
  movReg(STRING_R10, ireg, ctx);
  loadByteIndexed(dest, STRING_R11, STRING_R10, ctx);
  return true;
}

// Fold endsWith when both strings are available during compilation. This
// emits only the boolean result; it does not allocate string data or a buffer.
export function stringEndsWith(
  dest: number,
  valueExpr: ts.Expression,
  suffixExpr: ts.Expression,
  ctx: CompilerContext,
): boolean {
  const value = evalString(valueExpr, ctx);
  const suffix = evalString(suffixExpr, ctx);
  if (value === null || suffix === null) return false;
  movImm(dest, value.endsWith(suffix) ? 1 : 0, ctx);
  return true;
}

export function stringIncludes(dest: number, valueExpr: ts.Expression, needleExpr: ts.Expression, ctx: CompilerContext): boolean {
  const value = evalString(valueExpr, ctx);
  const needle = evalString(needleExpr, ctx);
  if (value === null || needle === null) return false;
  movImm(dest, value.includes(needle) ? 1 : 0, ctx);
  return true;
}

// Search a runtime UTF-8 C string for compile-time UTF-8 bytes. The outer
// index advances by one byte; the needle comparisons are emitted inline.
export function cStringIncludes(dest: number, base: number, needle: string, ctx: CompilerContext): boolean {
  if (needle.includes("\0")) return false;
  const id = writeIntern(needle, ctx);
  const needleLength = ctx.internLengths[id];
  const needleStart = ctx.internStarts[id];
  if (needleLength === undefined || needleStart === undefined || needleLength > 0x7fffffff) return false;
  if (needleLength === 0) {
    movImm(dest, 1, ctx);
    return true;
  }

  cmp({ reg: base }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  movImm(STRING_R10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(STRING_R11, base, STRING_R10, ctx);
  cmp({ reg: STRING_R11 }, { imm: 0 }, ctx);
  const endOfString = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  movReg(STRING_R11, STRING_R10, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i < needleLength; i++) {
    cmpByteIndexedImm(base, STRING_R11, ctx.internPool.getUint8(needleStart + i), ctx);
    mismatches.push(jccFalse(cmpJccFalse(CmpOp.Eq), ctx));
    addImm(STRING_R11, 1, ctx);
  }
  movImm(dest, 1, ctx);
  const found = jmp(ctx);

  const nextCandidate = ctx.instructs.length;
  for (const mismatch of mismatches) patchJump(mismatch, nextCandidate, ctx);
  addImm(STRING_R10, 1, ctx);
  const scanBack = jmp(ctx);
  patchJump(scanBack, scan, ctx);

  const noMatch = ctx.instructs.length;
  patchJump(missing, noMatch, ctx);
  patchJump(endOfString, noMatch, ctx);
  movImm(dest, 0, ctx);
  patchJump(found, ctx.instructs.length, ctx);
  return true;
}

// Compare a runtime UTF-8 C string with a compile-time suffix. The receiver
// stays in its existing register; r10 tracks the byte index and r11 holds each
// loaded byte. No temporary string or heap allocation is needed.
export function cStringEndsWith(dest: number, base: number, suffix: string, ctx: CompilerContext): boolean {
  if (suffix.includes("\0")) return false;
  const id = writeIntern(suffix, ctx);
  const suffixLength = ctx.internLengths[id];
  const suffixStart = ctx.internStarts[id];
  if (suffixLength === undefined || suffixStart === undefined || suffixLength > 0x7fffffff) return false;
  if (suffixLength === 0) {
    movImm(dest, 1, ctx);
    return true;
  }

  cmp({ reg: base }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  movImm(STRING_R10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(STRING_R11, base, STRING_R10, ctx);
  cmp({ reg: STRING_R11 }, { imm: 0 }, ctx);
  const scanDone = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  addImm(STRING_R10, 1, ctx);
  const scanBack = jmp(ctx);
  patchJump(scanBack, scan, ctx);
  patchJump(scanDone, ctx.instructs.length, ctx);

  cmp({ reg: STRING_R10 }, { imm: suffixLength }, ctx);
  const tooShort = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
  addImm(STRING_R10, -suffixLength, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i < suffixLength; i++) {
    loadByteIndexed(STRING_R11, base, STRING_R10, ctx);
    cmp({ reg: STRING_R11 }, { imm: ctx.internPool.getUint8(suffixStart + i) }, ctx);
    mismatches.push(jccFalse(cmpJccFalse(CmpOp.Eq), ctx));
    addImm(STRING_R10, 1, ctx);
  }

  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  const noMatch = ctx.instructs.length;
  patchJump(missing, noMatch, ctx);
  patchJump(tooShort, noMatch, ctx);
  for (const mismatch of mismatches) patchJump(mismatch, noMatch, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}


// Fold endsWith when both strings are available during compilation. This
// emits only the boolean result; it does not allocate string data or a buffer.
export function endsWith(
  dest: number,
  valueExpr: ts.Expression,
  suffixExpr: ts.Expression,
  ctx: CompilerContext,
): boolean {
  const value = evalString(valueExpr, ctx);
  const suffix = evalString(suffixExpr, ctx);
  if (value === null || suffix === null) return false;
  movImm(dest, value.endsWith(suffix) ? 1 : 0, ctx);
  return true;
}
