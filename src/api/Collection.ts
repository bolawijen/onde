import {
  ARG_ARGV_INDEX, ARG_CSTRING_REGISTER, ARG_LIST, ARG_STRING, readArgCount, readArgKind, readArgValue,
} from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import {
  addImm, cmp, cmpByteIndexed, cmpJccFalse, jccFalse, jmp, loadByteIndexed,
  loadElem, loadElemIndexed, movImm, movReg, patchJump, popReg, pushReg,
  storeElem, storeElemIndexed,
} from "../codegen/control-flow";
import { CMP_EQ, CMP_LT, CMP_NE } from "../codegen/ops";
import { exitProcess, mmapPreservingRegisters } from "../codegen/syscall";
import { loadApiValue } from "./arguments";
import { clearApiResult, MAP_KIND, SET_KIND, setApiResult } from "./runtime";

const RAX = 0;
const RCX = 1;
const RDX = 2;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;

const CAPACITY = 1024;
const KEYS_OFFSET = 16;
const VALUES_OFFSET = KEYS_OFFSET + CAPACITY * 8;
const STATES_OFFSET = VALUES_OFFSET + CAPACITY * 8;
const COLLECTION_BYTES = STATES_OFFSET + CAPACITY * 8;

function isStringArgument(args: number, index: number, ctx: CompilerContext): boolean {
  const kind = readArgKind(args, index, ctx);
  return kind === ARG_STRING || kind === ARG_CSTRING_REGISTER || kind === ARG_ARGV_INDEX;
}

export function constructCollection(
  args: number, ctx: CompilerContext, kind: number,
): number {
  const count = readArgCount(args, ctx);
  if (count === undefined || count > 1)
    throw new TypeError("Map and Set constructors accept at most one iterable");
  const iterableKind = count === 1 ? readArgKind(args, 0, ctx) : undefined;
  const iterable = count === 1 ? readArgValue(args, 0, ctx) : undefined;
  if (count === 1 && (iterableKind !== ARG_LIST || iterable === undefined))
    throw new TypeError("Map and Set constructors currently require an array literal iterable");

  const length = count === 0 ? 0 : readArgCount(iterable!, ctx);
  if (length === undefined)
    throw new TypeError("Map and Set constructor iterable is invalid");

  clearApiResult(ctx);
  mmapPreservingRegisters(COLLECTION_BYTES, RAX, ctx);
  if (length > 0) {
    movReg(R8, RAX, ctx);
    for (let index = 0; index < length; index++) {
      let keyArgs = iterable!;
      let keyIndex = index;
      let stringKey = isStringArgument(keyArgs, keyIndex, ctx);
      if (kind === MAP_KIND) {
        if (readArgKind(iterable!, index, ctx) !== ARG_LIST)
          throw new TypeError("Map constructor entries must be two-element array literals");
        const pair = readArgValue(iterable!, index, ctx);
        if (pair === undefined || readArgCount(pair, ctx) !== 2)
          throw new TypeError("Map constructor entries must contain a key and value");
        keyArgs = pair;
        keyIndex = 0;
        stringKey = isStringArgument(keyArgs, keyIndex, ctx);
      }

      pushReg(R8, ctx);
      if (!loadApiValue(R9, keyArgs, keyIndex, ctx)) {
        popReg(R8, ctx);
        throw new TypeError(kind === MAP_KIND
          ? "Map constructor key cannot be lowered"
          : "Set constructor value cannot be lowered");
      }
      popReg(R8, ctx);

      if (kind === MAP_KIND) {
        pushReg(R8, ctx);
        pushReg(R9, ctx);
        if (!loadApiValue(R10, keyArgs, 1, ctx)) {
          popReg(R9, ctx);
          popReg(R8, ctx);
          throw new TypeError("Map constructor value cannot be lowered");
        }
        popReg(R9, ctx);
        popReg(R8, ctx);
      } else {
        movReg(R10, R9, ctx);
      }

      // Reuse the same lookup/update path as Map.set and Set.add.
      pushReg(R10, ctx);
      const found = emitSearch(ctx, stringKey);
      popReg(R10, ctx);
      emitAppend(RAX, ctx);
      patchJump(found, ctx.instructs.length, ctx);
      storeAt(VALUES_OFFSET, R10, ctx);
      movReg(RAX, R8, ctx);
    }
  }
  setApiResult(ctx, kind);
  return RAX;
}

function emitSearch(ctx: CompilerContext, stringKey: boolean): number {
  // Remember the first deleted slot so inserts can reuse tombstones.
  movImm(R10, -1, ctx);
  movImm(R11, 0, ctx);
  const loop = ctx.instructs.length;
  // String comparison uses RDX as a byte scratch, so reload the high-water mark each pass.
  loadElem(RDX, R8, 0, 8, false, ctx);
  cmp({ reg: R11 }, { reg: RDX }, ctx);
  const exhausted = jccFalse(cmpJccFalse(CMP_LT), ctx);

  movReg(RCX, R8, ctx);
  addImm(RCX, STATES_OFFSET, ctx);
  loadElemIndexed(RAX, RCX, R11, 8, false, ctx);
  cmp({ reg: RAX }, { imm: 1 }, ctx);
  const notActive = jccFalse(cmpJccFalse(CMP_EQ), ctx);

  movReg(RCX, R8, ctx);
  addImm(RCX, KEYS_OFFSET, ctx);
  loadElemIndexed(RAX, RCX, R11, 8, false, ctx);
  let differentKey: number;
  let found: number;
  if (stringKey) {
    // Preserve the slot state while RAX is reused as the byte offset.
    pushReg(RAX, ctx);
    movReg(RCX, RAX, ctx);
    movImm(RAX, 0, ctx);
    const compareString = ctx.instructs.length;
    loadByteIndexed(RDX, RCX, RAX, ctx);
    cmpByteIndexed(R9, RAX, RDX, ctx);
    const byteDiffers = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    cmp({ reg: RDX }, { imm: 0 }, ctx);
    const stringEnd = jccFalse(cmpJccFalse(CMP_NE), ctx);
    addImm(RAX, 1, ctx);
    patchJump(jmp(ctx), compareString, ctx);

    const matched = ctx.instructs.length;
    popReg(RAX, ctx);
    found = jmp(ctx);
    const mismatch = ctx.instructs.length;
    popReg(RAX, ctx);
    differentKey = jmp(ctx);
    patchJump(byteDiffers, mismatch, ctx);
    patchJump(stringEnd, matched, ctx);
  } else {
    cmp({ reg: RAX }, { reg: R9 }, ctx);
    differentKey = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    found = jmp(ctx);
  }

  const inactive = ctx.instructs.length;
  patchJump(notActive, inactive, ctx);
  // State 2 is a deleted entry; retain the first one for insertion.
  cmp({ reg: RAX }, { imm: 2 }, ctx);
  const notDeleted = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  cmp({ reg: R10 }, { imm: -1 }, ctx);
  const alreadyRemembered = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movReg(R10, R11, ctx);
  patchJump(alreadyRemembered, ctx.instructs.length, ctx);

  const next = ctx.instructs.length;
  patchJump(differentKey, next, ctx);
  patchJump(notDeleted, next, ctx);
  addImm(R11, 1, ctx);
  patchJump(jmp(ctx), loop, ctx);

  const end = ctx.instructs.length;
  patchJump(exhausted, end, ctx);
  cmp({ reg: R10 }, { imm: -1 }, ctx);
  const noDeletedSlot = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  const selected = jmp(ctx);
  const deletedSlot = ctx.instructs.length;
  movReg(R11, R10, ctx);
  patchJump(noDeletedSlot, deletedSlot, ctx);
  patchJump(selected, ctx.instructs.length, ctx);
  return found;
}

function storeAt(offset: number, value: number, ctx: CompilerContext): void {
  movReg(RCX, R8, ctx);
  addImm(RCX, offset, ctx);
  storeElemIndexed(RCX, R11, value, 8, ctx);
}

function loadAt(dest: number, offset: number, ctx: CompilerContext): void {
  movReg(RCX, R8, ctx);
  addImm(RCX, offset, ctx);
  loadElemIndexed(dest, RCX, R11, 8, false, ctx);
}

function emitAppend(dest: number, ctx: CompilerContext): void {
  cmp({ reg: R11 }, { imm: CAPACITY }, ctx);
  const overflow = jccFalse(cmpJccFalse(CMP_LT), ctx);
  storeAt(KEYS_OFFSET, R9, ctx);
  storeAt(VALUES_OFFSET, R10, ctx);
  movImm(RAX, 1, ctx);
  storeAt(STATES_OFFSET, RAX, ctx);

  // Advance the high-water mark only when inserting beyond its end.
  loadElem(RDX, R8, 0, 8, false, ctx);
  cmp({ reg: R11 }, { reg: RDX }, ctx);
  const reused = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movReg(RAX, R11, ctx);
  addImm(RAX, 1, ctx);
  storeElem(R8, 0, RAX, 8, ctx);
  patchJump(reused, ctx.instructs.length, ctx);

  loadElem(RAX, R8, 8, 8, false, ctx);
  addImm(RAX, 1, ctx);
  storeElem(R8, 8, RAX, 8, ctx);
  movReg(dest, R8, ctx);
  const appended = jmp(ctx);
  patchJump(overflow, ctx.instructs.length, ctx);
  exitProcess(ctx, 1);
  patchJump(appended, ctx.instructs.length, ctx);
}

function expectedCount(kind: number, method: string): number {
  if (method === "clear") return 1;
  if (kind === MAP_KIND && method === "set") return 3;
  if (kind === SET_KIND && method === "add") return 2;
  if ((kind === MAP_KIND && (method === "get" || method === "has" || method === "delete")) ||
      (kind === SET_KIND && (method === "has" || method === "delete"))) return 2;
  return -1;
}

export function collectionSize(args: number, ctx: CompilerContext, kind: number): number {
  if (readArgCount(args, ctx) !== 1 || !loadApiValue(R8, args, 0, ctx))
    throw new TypeError("collection size requires a valid receiver");
  clearApiResult(ctx);
  if (kind !== MAP_KIND && kind !== SET_KIND)
    throw new TypeError("invalid collection kind");
  loadElem(RAX, R8, 8, 8, false, ctx);
  return RAX;
}

export function collectionCall(
  args: number, ctx: CompilerContext, kind: number, method: string,
): number {
  const expected = expectedCount(kind, method);
  if (expected < 0 || readArgCount(args, ctx) !== expected)
    throw new TypeError("invalid collection method or argument count");
  if (!loadApiValue(R8, args, 0, ctx))
    throw new TypeError("collection method requires a valid receiver");
  clearApiResult(ctx);

  if (method === "clear") {
    movImm(RAX, 0, ctx);
    storeElem(R8, 0, RAX, 8, ctx);
    storeElem(R8, 8, RAX, 8, ctx);
    return RAX;
  }

  if (!loadApiValue(R9, args, 1, ctx))
    throw new TypeError("collection key cannot be lowered");
  const stringKey = isStringArgument(args, 1, ctx);
  if (kind === MAP_KIND && method === "set") {
    if (!loadApiValue(R10, args, 2, ctx))
      throw new TypeError("Map.set value cannot be lowered");
  } else if (kind === SET_KIND && method === "add") {
    movReg(R10, R9, ctx);
  }

  if (method === "set" || method === "add") pushReg(R10, ctx);
  const found = emitSearch(ctx, stringKey);
  if (method === "set" || method === "add") popReg(R10, ctx);

  if (method === "set" || method === "add") {
    emitAppend(RAX, ctx);
    patchJump(found, ctx.instructs.length, ctx);
    storeAt(VALUES_OFFSET, R10, ctx);
    movReg(RAX, R8, ctx);
    setApiResult(ctx, kind);
    return RAX;
  }

  movImm(RAX, 0, ctx);
  const missed = jmp(ctx);
  patchJump(found, ctx.instructs.length, ctx);
  if (method === "get") loadAt(RAX, VALUES_OFFSET, ctx);
  else if (method === "has") movImm(RAX, 1, ctx);
  else if (method === "delete") {
    movImm(RAX, 2, ctx);
    storeAt(STATES_OFFSET, RAX, ctx);
    loadElem(RAX, R8, 8, 8, false, ctx);
    addImm(RAX, -1, ctx);
    storeElem(R8, 8, RAX, 8, ctx);
    movImm(RAX, 1, ctx);
  }
  patchJump(missed, ctx.instructs.length, ctx);
  return RAX;
}
