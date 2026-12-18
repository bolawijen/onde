import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readArgCount, readArgString } from "./args";
import { readIntern, writeIntern } from "../name";
import { readNameId, readNameLocation } from "../name";
import { loadNameLocation } from "./local-storage";
import { mmapPreservingRegisters } from "./syscall";
import { cmpJccFalse, addImm, cmp, cmpByteIndexedImm, jccFalse, jmp, loadByteIndexed, movImm, movReg, patchJump, storeElemIndexed } from "./control-flow";
import { CMP_NE, CMP_EQ, CMP_GE, CMP_LT } from "./ops";
import { stringAddr, evalString, numericLiteral } from "./tables";

const R10 = 10;
const R11 = 11;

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

function stringCharConstant(dest: number, value: string, indexExpr: ts.Expression, ctx: CompilerContext): boolean {
  const chars = [...value];
  const index = numericLiteral(indexExpr);
  if (index === undefined || index < 0 || index >= chars.length) return false;
  movImm(dest, chars[index].codePointAt(0)!, ctx);
  return true;
}

function stringCharIndexed(dest: number, value: string, indexExpr: ts.Expression, ctx: CompilerContext): boolean {
  if (indexExpr.kind !== SyntaxKind.Identifier || dest === R10 || dest === R11) return false;
  const id = readIntern(identifierText(indexExpr as ts.Identifier), ctx);
  const location = readNameLocation(id, ctx);
  const ireg = location?.kind === "global" && location.register !== undefined
    ? location.register : location ? R10 : readNameId(id, ctx);
  if (ireg === undefined) return false;
  if (location && !(location.kind === "global" && location.register !== undefined))
    loadNameLocation(R10, location, ctx.functionFrame ?? undefined, ctx);
  stringAddr(R11, value, ctx);
  movReg(R10, ireg, ctx);
  loadByteIndexed(dest, R11, R10, ctx);
  return true;
}

export function stringChar(dest: number, value: string, indexExpr: ts.Expression, ctx: CompilerContext): boolean {
  return numericLiteral(indexExpr) !== undefined
    ? stringCharConstant(dest, value, indexExpr, ctx)
    : stringCharIndexed(dest, value, indexExpr, ctx);
}

export function char(dest: number, value: string, indexExpr: ts.Expression, ctx: CompilerContext): boolean {
  return numericLiteral(indexExpr) !== undefined
    ? stringCharConstant(dest, value, indexExpr, ctx)
    : stringCharIndexed(dest, value, indexExpr, ctx);
}

// Compare a runtime UTF-8 C string with a compile-time prefix. Only the
// prefix bytes are read; the receiver remains in its existing register.
export function cStringSliceWithoutSuffix(
  dest: number, base: number, suffixLength: number, ctx: CompilerContext,
): boolean {
  if (suffixLength !== 3 && suffixLength !== 4) return false;

  // Find the terminating NUL and calculate max(length - suffixLength, 0).
  // Resolver candidates are filesystem paths, whose extension bytes are ASCII.
  movImm(R10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(R11, base, R10, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  const scanned = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(scanned, ctx.instructs.length, ctx);

  cmp({ reg: R10 }, { imm: suffixLength }, ctx);
  const shorter = jccFalse(cmpJccFalse(CMP_GE), ctx);
  movReg(8, R10, ctx);
  addImm(8, -suffixLength, ctx);
  const lengthReady = jmp(ctx);
  patchJump(shorter, ctx.instructs.length, ctx);
  movImm(8, 0, ctx);
  patchJump(lengthReady, ctx.instructs.length, ctx);

  // Linux path names are bounded by PATH_MAX; reserve one page including NUL.
  // Preserve the input base (r7) and output length (r8) across mmap.
  mmapPreservingRegisters(4096, 9, ctx);
  movImm(R10, 0, ctx);
  const copy = ctx.instructs.length;
  cmp({ reg: R10 }, { reg: 8 }, ctx);
  const copied = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByteIndexed(R11, base, R10, ctx);
  storeElemIndexed(9, R10, R11, 1, ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), copy, ctx);
  patchJump(copied, ctx.instructs.length, ctx);
  movImm(R11, 0, ctx);
  storeElemIndexed(9, 8, R11, 1, ctx);
  if (dest !== 9) movReg(dest, 9, ctx);
  return true;
}

// Compare a runtime UTF-8 C string with a compile-time prefix. Only the
// prefix bytes are read; the receiver remains in its existing register.
export function cStringStartsWith(dest: number, base: number, prefix: string, ctx: CompilerContext): boolean {
  if (prefix.includes("\\0")) return false;
  const id = writeIntern(prefix, ctx);
  const length = ctx.internLengths[id];
  const start = ctx.internStarts[id];
  if (length === undefined || start === undefined || length > 0x7fffffff) return false;
  cmp({ reg: base }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movImm(R10, 0, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i < length; i++) {
    loadByteIndexed(R11, base, R10, ctx);
    cmp({ reg: R11 }, { imm: ctx.internPool.getUint8(start + i) }, ctx);
    mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
    addImm(R10, 1, ctx);
  }
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  const noMatch = ctx.instructs.length;
  patchJump(missing, noMatch, ctx);
  for (let i = 0; i < mismatches.length; i++) patchJump(mismatches[i], noMatch, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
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
  if (ctx.internLengths[writeIntern(needle, ctx)] === undefined) return false;
  if (ctx.internLengths[writeIntern(needle, ctx)] > 0x7fffffff) return false;
  return cStringIncludesInterned(dest, base, writeIntern(needle, ctx), ctx);
}

function cStringIncludesInterned(dest: number, base: number, id: number, ctx: CompilerContext): boolean {
  if (ctx.internStarts[id] === undefined) return false;
  if (ctx.internLengths[id] === 0) {
    movImm(dest, 1, ctx);
    return true;
  }
  return cStringIncludesScan(dest, base, ctx.internLengths[id], ctx.internStarts[id], ctx);
}

type CStringSearchState = {
  missing: number;
  scan: number;
  endOfString: number;
  mismatches: number[];
  found: number;
  nextCandidate: number;
  noMatch: number;
};

function beginCStringSearch(base: number, ctx: CompilerContext): CStringSearchState {
  cmp({ reg: base }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movImm(R10, 0, ctx);
  return {
    missing,
    scan: ctx.instructs.length,
    endOfString: -1,
    mismatches: [],
    found: -1,
    nextCandidate: -1,
    noMatch: -1,
  };
}

function checkCStringNeedle(
  base: number, length: number, start: number, state: CStringSearchState, ctx: CompilerContext,
): void {
  for (let i = 0; i < length; i++) {
    cmpByteIndexedImm(base, R11, ctx.internPool.getUint8(start + i), ctx);
    state.mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
    addImm(R11, 1, ctx);
  }
}

function patchCStringMismatches(mismatches: number[], target: number, ctx: CompilerContext): void {
  for (let i = 0; i < mismatches.length; i++) patchJump(mismatches[i], target, ctx);
}

function finishCStringSearch(dest: number, state: CStringSearchState, ctx: CompilerContext): void {
  state.nextCandidate = ctx.instructs.length;
  patchCStringMismatches(state.mismatches, state.nextCandidate, ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), state.scan, ctx);
  state.noMatch = ctx.instructs.length;
  patchJump(state.missing, state.noMatch, ctx);
  patchJump(state.endOfString, state.noMatch, ctx);
  movImm(dest, 0, ctx);
  patchJump(state.found, ctx.instructs.length, ctx);
}

function cStringIncludesScan(dest: number, base: number, length: number, start: number, ctx: CompilerContext): boolean {
  const state = beginCStringSearch(base, ctx);
  loadByteIndexed(R11, base, R10, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  state.endOfString = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movReg(R11, R10, ctx);
  checkCStringNeedle(base, length, start, state, ctx);
  movImm(dest, 1, ctx);
  state.found = jmp(ctx);
  finishCStringSearch(dest, state, ctx);
  return true;
}

type CStringSuffixState = {
  length: number;
  start: number;
  missing: number;
  scan: number;
  scanDone: number;
  tooShort: number;
  mismatches: number[];
  done: number;
  noMatch: number;
};

function internCStringSuffix(suffix: string, ctx: CompilerContext): CStringSuffixState | undefined {
  if (suffix.includes("\0")) return undefined;
  const id = writeIntern(suffix, ctx);
  const length = ctx.internLengths[id];
  const start = ctx.internStarts[id];
  if (length === undefined || start === undefined || length > 0x7fffffff) return undefined;
  return {
    length, start, missing: -1, scan: -1, scanDone: -1,
    tooShort: -1, mismatches: [], done: -1, noMatch: -1,
  };
}

function beginCStringSuffixScan(base: number, state: CStringSuffixState, ctx: CompilerContext): void {
  cmp({ reg: base }, { imm: 0 }, ctx);
  state.missing = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movImm(R10, 0, ctx);
  state.scan = ctx.instructs.length;
}

function checkCStringSuffix(base: number, state: CStringSuffixState, ctx: CompilerContext): void {
  for (let i = 0; i < state.length; i++) {
    loadByteIndexed(R11, base, R10, ctx);
    cmp({ reg: R11 }, { imm: ctx.internPool.getUint8(state.start + i) }, ctx);
    state.mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
    addImm(R10, 1, ctx);
  }
}

function patchCStringSuffixMismatches(state: CStringSuffixState, ctx: CompilerContext): void {
  for (let i = 0; i < state.mismatches.length; i++)
    patchJump(state.mismatches[i], state.noMatch, ctx);
}

function finishCStringSuffix(dest: number, state: CStringSuffixState, ctx: CompilerContext): void {
  state.noMatch = ctx.instructs.length;
  patchJump(state.missing, state.noMatch, ctx);
  patchJump(state.tooShort, state.noMatch, ctx);
  patchCStringSuffixMismatches(state, ctx);
  movImm(dest, 0, ctx);
  patchJump(state.done, ctx.instructs.length, ctx);
}

// Compare a runtime UTF-8 C string with a compile-time suffix. The receiver
// stays in its existing register; r10 tracks the byte index and r11 holds each
// loaded byte. No temporary string or heap allocation is needed.
export function cStringEndsWith(dest: number, base: number, suffix: string, ctx: CompilerContext): boolean {
  const state = internCStringSuffix(suffix, ctx);
  if (state === undefined) return false;
  if (state.length === 0) {
    movImm(dest, 1, ctx);
    return true;
  }

  beginCStringSuffixScan(base, state, ctx);
  loadByteIndexed(R11, base, R10, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  state.scanDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), state.scan, ctx);
  patchJump(state.scanDone, ctx.instructs.length, ctx);

  cmp({ reg: R10 }, { imm: state.length }, ctx);
  state.tooShort = jccFalse(cmpJccFalse(CMP_GE), ctx);
  addImm(R10, -state.length, ctx);
  checkCStringSuffix(base, state, ctx);

  movImm(dest, 1, ctx);
  state.done = jmp(ctx);
  finishCStringSuffix(dest, state, ctx);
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


// Fold startsWith when both strings are available during compilation.
export function stringStartsWith(
  dest: number,
  valueExpr: ts.Expression,
  prefixExpr: ts.Expression,
  ctx: CompilerContext,
): boolean {
  const value = evalString(valueExpr, ctx);
  const prefix = evalString(prefixExpr, ctx);
  if (value === null || prefix === null) return false;
  movImm(dest, value.startsWith(prefix) ? 1 : 0, ctx);
  return true;
}
