import type { CompilerContext } from "../codegen/context";
import { ARG_ARGV_INDEX, ARG_CSTRING_REGISTER, ARG_REGISTER, readArgCount, readArgKind, readArgValue, readArgString } from "../codegen/args";
import { bunArg } from "../codegen/calls";
import { addImm, cmp, jccFalse, jmp, loadByte, movImm, movReg, storeByte, patchJump } from "../codegen/control-flow";
import { CMP_LT, CMP_LE, CMP_GT, CMP_GE, CMP_EQ, CMP_NE } from "../codegen/ops";
import { cmpJccFalse } from "../codegen/control-flow";
import { movPatch } from "../codegen/patch";
import { SYS_GETCWD, mmap } from "../codegen/syscall";

const RAX = 0;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;
const R12 = 12;
const R13 = 13;
const R14 = 14;
const R15 = 15;

export function basename(args: number, ctx: CompilerContext) {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("path.basename accepts one runtime string");
  const kind = readArgKind(args, 0, ctx);
  const value = readArgValue(args, 0, ctx);
  if (value === undefined || kind === ARG_ARGV_INDEX && value < 2 ||
      kind !== ARG_ARGV_INDEX && kind !== ARG_CSTRING_REGISTER)
    throw new TypeError("path.basename requires a Bun.argv string or runtime string variable");

  // Keep the input C-string pointer in r10 and scan forward to NUL.
  if (kind === ARG_ARGV_INDEX) bunArg(R10, value, ctx);
  else movReg(R10, value, ctx);
  cmp({ reg: R10 }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movReg(R8, R10, ctx);
  const scan = ctx.instructs.length;
  loadByte(R11, R8, 0, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  const scanDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R8, 1, ctx);
  const scanBack = jmp(ctx);
  patchJump(scanBack, scan, ctx);
  patchJump(scanDone, ctx.instructs.length, ctx);

  // Strip trailing separators, then scan backward to the previous separator.
  // For an empty/all-separator path, return the NUL byte itself.
  movReg(R9, R8, ctx);
  addImm(R9, -1, ctx);
  const trim = ctx.instructs.length;
  cmp({ reg: R9 }, { reg: R10 }, ctx);
  const empty = jccFalse(cmpJccFalse(CMP_GE), ctx);
  loadByte(R11, R9, 0, ctx);
  cmp({ reg: R11 }, { imm: 0x2f }, ctx);
  const trimmed = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  addImm(R9, -1, ctx);
  const trimBack = jmp(ctx);
  patchJump(trimBack, trim, ctx);

  const findStart = ctx.instructs.length;
  patchJump(trimmed, findStart, ctx);
  // R9 is the last non-separator byte. Preserve its end as the C-string NUL
  // position while R9 is reused to find the basename start.
  movReg(R8, R9, ctx);
  addImm(R8, 1, ctx);
  const find = ctx.instructs.length;
  loadByte(R11, R9, 0, ctx);
  cmp({ reg: R11 }, { imm: 0x2f }, ctx);
  const foundSlash = jccFalse(cmpJccFalse(CMP_NE), ctx);
  cmp({ reg: R9 }, { reg: R10 }, ctx);
  const reachedInput = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R9, -1, ctx);
  const findBack = jmp(ctx);
  patchJump(findBack, find, ctx);

  // A trailing slash would otherwise remain after the returned component.
  // argv storage is writable; terminate the basename slice in place.
  const slashTarget = ctx.instructs.length;
  patchJump(foundSlash, slashTarget, ctx);
  addImm(R9, 1, ctx);
  const haveStart = jmp(ctx);
  const inputTarget = ctx.instructs.length;
  patchJump(reachedInput, inputTarget, ctx);
  movReg(R9, R10, ctx);
  const haveInput = jmp(ctx);

  const emptyTarget = ctx.instructs.length;
  patchJump(empty, emptyTarget, ctx);
  movReg(R9, R8, ctx);
  const done = ctx.instructs.length;
  patchJump(haveStart, done, ctx);
  patchJump(haveInput, done, ctx);
  movImm(R11, 0, ctx);
  storeByte(R8, 0, R11, ctx);
  movReg(RAX, R9, ctx);

  const finish = jmp(ctx);
  const missingTarget = ctx.instructs.length;
  patchJump(missing, missingTarget, ctx);
  const _emptyOff = ctx.internPool.length; ctx.internPool.push(0);
  movPatch(RAX, _emptyOff, ctx);
  patchJump(finish, ctx.instructs.length, ctx);
  return RAX;
}



function pathArgument(args: number, ctx: CompilerContext, operation: string): { path: string } | { kind: number; value: number } {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError(`path.${operation} accepts exactly one path`);
  const kind = readArgKind(args, 0, ctx);
  const value = readArgValue(args, 0, ctx);
  const path = readArgString(args, 0, ctx);
  if (path !== undefined) {
    if (path.includes("\\0")) throw new TypeError(`path.${operation} path cannot contain a null byte`);
    return { path };
  }
  if (value === undefined ||
      (kind !== ARG_ARGV_INDEX && kind !== ARG_CSTRING_REGISTER && kind !== ARG_REGISTER) ||
      kind === ARG_ARGV_INDEX && value < 2)
    throw new TypeError(`path.${operation} requires a literal or runtime string`);
  return { kind, value };
}

function emitStaticPathResult(value: string, ctx: CompilerContext): number {
  const offset = ctx.internPool.length;
  ctx.internPool.writeUtf8(value);
  ctx.internPool.push(0);
  movPatch(RAX, offset, ctx);
  return RAX;
}

function loadPathArgument(argument: { kind: number; value: number }, ctx: CompilerContext): void {
  if (argument.kind === ARG_ARGV_INDEX) bunArg(R14, argument.value, ctx);
  else movReg(R14, argument.value, ctx);
}

function dirnameValue(path: string): string {
  if (path.length === 0) return ".";
  let end = path.length;
  while (end > 1 && path.charCodeAt(end - 1) === 0x2f) end--;
  let slash = path.lastIndexOf("/", end - 1);
  if (slash < 0) return ".";
  while (slash > 1 && path.charCodeAt(slash - 1) === 0x2f) slash--;
  return slash === 0 ? "/" : path.slice(0, slash);
}

function extnameValue(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (base === "." || base === "..") return "";
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot);
}

export function dirname(args: number, ctx: CompilerContext): number {
  const argument = pathArgument(args, ctx, "dirname");
  if ("path" in argument) return emitStaticPathResult(dirnameValue(argument.path), ctx);
  loadPathArgument(argument, ctx);

  // The result is copied into writable storage; never insert a NUL into the
  // caller's input string, which may be shared with another module operation.
  const emptyPath = emitStaticPathResult(".", ctx);
  const emptyJump = jmp(ctx);
  const dynamicStart = ctx.instructs.length;
  // The null-pointer fallback above is patched around the dynamic body below.
  void emptyPath;
  void emptyJump;
  patchJump(emptyJump, ctx.instructs.length, ctx);
  mmap(4096, R12, ctx);
  movReg(R13, R14, ctx);
  const scan = ctx.instructs.length;
  loadByte(R15, R13, 0, ctx);
  cmp({ reg: R15 }, { imm: 0 }, ctx);
  const scanDone = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  addImm(R13, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(scanDone, ctx.instructs.length, ctx);

  movReg(R8, R14, ctx);
  addImm(R8, 1, ctx);
  const trim = ctx.instructs.length;
  cmp({ reg: R13 }, { reg: R8 }, ctx);
  const trimDoneAtRoot = jccFalse(cmpJccFalse(CMP_GT), ctx);
  loadByte(R15, R13, -1, ctx);
  cmp({ reg: R15 }, { imm: 0x2f }, ctx);
  const trimDone = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  addImm(R13, -1, ctx);
  patchJump(jmp(ctx), trim, ctx);
  const searchStart = ctx.instructs.length;
  patchJump(trimDoneAtRoot, searchStart, ctx);
  patchJump(trimDone, searchStart, ctx);

  const search = ctx.instructs.length;
  cmp({ reg: R13 }, { reg: R14 }, ctx);
  const noSlash = jccFalse(cmpJccFalse(CMP_GT), ctx);
  addImm(R13, -1, ctx);
  loadByte(R15, R13, 0, ctx);
  cmp({ reg: R15 }, { imm: 0x2f }, ctx);
  const notSlash = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  patchJump(jmp(ctx), search, ctx);

  const foundSlash = ctx.instructs.length;
  patchJump(notSlash, search, ctx);
  cmp({ reg: R13 }, { reg: R14 }, ctx);
  const rootSlash = jccFalse(cmpJccFalse(CMP_GT), ctx);
  const trimDuplicate = ctx.instructs.length;
  cmp({ reg: R13 }, { reg: R14 }, ctx);
  const duplicatesDoneAtRoot = jccFalse(cmpJccFalse(CMP_GT), ctx);
  loadByte(R15, R13, -1, ctx);
  cmp({ reg: R15 }, { imm: 0x2f }, ctx);
  const duplicatesDone = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  addImm(R13, -1, ctx);
  patchJump(jmp(ctx), trimDuplicate, ctx);
  const copyStart = ctx.instructs.length;
  patchJump(duplicatesDoneAtRoot, copyStart, ctx);
  patchJump(duplicatesDone, copyStart, ctx);
  const prepareRoot = jmp(ctx);
  const rootStart = ctx.instructs.length;
  patchJump(rootSlash, rootStart, ctx);
  movReg(R13, R14, ctx);
  addImm(R13, 1, ctx);
  const copy = ctx.instructs.length;
  patchJump(prepareRoot, copy, ctx);

  movReg(R8, R14, ctx);
  movReg(R9, R12, ctx);
  const copyLoop = ctx.instructs.length;
  cmp({ reg: R8 }, { reg: R13 }, ctx);
  const copyDone = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByte(R15, R8, 0, ctx);
  storeByte(R9, 0, R15, ctx);
  addImm(R8, 1, ctx);
  addImm(R9, 1, ctx);
  patchJump(jmp(ctx), copyLoop, ctx);
  const terminate = ctx.instructs.length;
  patchJump(copyDone, terminate, ctx);
  movImm(R15, 0, ctx);
  storeByte(R9, 0, R15, ctx);
  movReg(RAX, R12, ctx);
  const successDone = jmp(ctx);
  const noSlashTarget = ctx.instructs.length;
  patchJump(noSlash, noSlashTarget, ctx);
  emitStaticPathResult(".", ctx);
  patchJump(successDone, ctx.instructs.length, ctx);
  void dynamicStart;
  return RAX;
}

export function extname(args: number, ctx: CompilerContext): number {
  const argument = pathArgument(args, ctx, "extname");
  if ("path" in argument) return emitStaticPathResult(extnameValue(argument.path), ctx);
  loadPathArgument(argument, ctx);
  mmap(4096, R12, ctx);
  movReg(R13, R14, ctx); // scan cursor and end pointer
  movReg(R8, R14, ctx);  // start of the basename
  movImm(R9, 0, ctx);    // last dot in the basename, or zero
  const scan = ctx.instructs.length;
  loadByte(R15, R13, 0, ctx);
  cmp({ reg: R15 }, { imm: 0 }, ctx);
  const scanDone = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  cmp({ reg: R15 }, { imm: 0x2f }, ctx);
  const notSlash = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movReg(R8, R13, ctx);
  addImm(R8, 1, ctx);
  movImm(R9, 0, ctx);
  const next = jmp(ctx);
  const checkDot = ctx.instructs.length;
  patchJump(notSlash, checkDot, ctx);
  cmp({ reg: R15 }, { imm: 0x2e }, ctx);
  const notDot = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movReg(R9, R13, ctx);
  const advance = ctx.instructs.length;
  patchJump(notDot, advance, ctx);
  patchJump(next, advance, ctx);
  addImm(R13, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  const afterScan = ctx.instructs.length;
  patchJump(scanDone, afterScan, ctx);

  cmp({ reg: R9 }, { imm: 0 }, ctx);
  const noExtension = jccFalse(cmpJccFalse(CMP_NE), ctx);
  cmp({ reg: R9 }, { reg: R8 }, ctx);
  const dotfile = jccFalse(cmpJccFalse(CMP_GT), ctx);
  movReg(R10, 12, ctx);
  const copy = ctx.instructs.length;
  cmp({ reg: R9 }, { reg: R13 }, ctx);
  const copyDone = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByte(R15, R9, 0, ctx);
  storeByte(R10, 0, R15, ctx);
  addImm(R9, 1, ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), copy, ctx);
  const terminate = ctx.instructs.length;
  patchJump(copyDone, terminate, ctx);
  movImm(R15, 0, ctx);
  storeByte(R10, 0, R15, ctx);
  const successDone = jmp(ctx);
  const empty = ctx.instructs.length;
  patchJump(noExtension, empty, ctx);
  patchJump(dotfile, empty, ctx);
  movImm(R15, 0, ctx);
  storeByte(R12, 0, R15, ctx);
  patchJump(successDone, ctx.instructs.length, ctx);
  movReg(RAX, R12, ctx);
  return RAX;
}

/**
 * Resolve path segments against the process working directory.
 * Absolute segments reset the accumulated path; relative segments append.
 */
function resolvePath(args: number, ctx: CompilerContext, includeCwd: boolean): number {
  const count = readArgCount(args, ctx);
  if (count === undefined || count < 1)
    throw new TypeError("path.resolve requires at least one path");

  const segments: Array<{ kind: number; value: number; offset: number }> = [];
  for (let i = 0; i < count; i++) {
    const kind = readArgKind(args, i, ctx);
    const value = readArgValue(args, i, ctx);
    const path = readArgString(args, i, ctx);
    if (path !== undefined) {
      if (path.includes("\\0")) throw new TypeError("path.resolve path cannot contain a null byte");
      const offset = ctx.internPool.length;
      ctx.internPool.writeUtf8(path);
      ctx.internPool.push(0);
      segments.push({ kind, value: offset, offset });
      continue;
    }
    if (value === undefined ||
        (kind !== ARG_ARGV_INDEX && kind !== ARG_CSTRING_REGISTER && kind !== ARG_REGISTER) ||
        kind === ARG_ARGV_INDEX && value < 2)
      throw new TypeError("path.resolve requires string path arguments");
    segments.push({ kind, value, offset: -1 });
  }

  const R12 = 12; // output buffer
  const R13 = 13; // output cursor
  const R14 = 14; // current input pointer
  const R15 = 15; // temporary byte
  mmap(4096, R12, ctx);

  if (includeCwd) {
    // Start with cwd. A later absolute segment resets the cursor to the buffer.
    ctx.instructs.push(0xb8, SYS_GETCWD, 0, 0, 0);
    movReg(7, R12, ctx);
    movImm(6, 4096, ctx);
    ctx.instructs.push(0x0f, 0x05);
    cmp({ reg: 0 }, { imm: 0 }, ctx);
    const cwdOk = jccFalse(cmpJccFalse(CMP_GT), ctx);
    ctx.instructs.push(0xbf, 1, 0, 0, 0, 0xb8, 0x3c, 0, 0, 0, 0x0f, 0x05);
    patchJump(cwdOk, ctx.instructs.length, ctx);
  
    movReg(R13, R12, ctx);
    const cwdScan = ctx.instructs.length;
    loadByte(R15, R13, 0, ctx);
    cmp({ reg: R15 }, { imm: 0 }, ctx);
    const cwdEnd = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    addImm(R13, 1, ctx);
    const cwdNext = jmp(ctx);
    patchJump(cwdNext, cwdScan, ctx);
    patchJump(cwdEnd, ctx.instructs.length, ctx);
  } else {
    // path.join starts with an empty output; path.resolve starts with cwd.
    movReg(R13, R12, ctx);
  }

  for (const segment of segments) {
    if (segment.offset >= 0) movPatch(R14, segment.offset, ctx);
    else if (segment.kind === ARG_ARGV_INDEX) bunArg(R14, segment.value, ctx);
    else movReg(R14, segment.value, ctx);

    // An absolute segment replaces everything accumulated so far.
    loadByte(R15, R14, 0, ctx);
    cmp({ reg: R15 }, { imm: 0x2f }, ctx);
    const relative = jccFalse(cmpJccFalse(CMP_NE), ctx);
    movReg(R13, R12, ctx);
    const segmentStart = ctx.instructs.length;
    patchJump(relative, segmentStart, ctx);

    // Add a separator between non-empty components unless one is present.
    cmp({ reg: R13 }, { reg: R12 }, ctx);
    const emptyOutput = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    addImm(R13, -1, ctx);
    loadByte(R15, R13, 0, ctx);
    addImm(R13, 1, ctx);
    cmp({ reg: R15 }, { imm: 0x2f }, ctx);
    const hasSlash = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    movImm(R15, 0x2f, ctx);
    storeByte(R13, 0, R15, ctx);
    addImm(R13, 1, ctx);
    const separatorDone = jmp(ctx);
    patchJump(emptyOutput, ctx.instructs.length, ctx);
    patchJump(hasSlash, ctx.instructs.length, ctx);
    patchJump(separatorDone, ctx.instructs.length, ctx);

    const copy = ctx.instructs.length;
    loadByte(R15, R14, 0, ctx);
    cmp({ reg: R15 }, { imm: 0 }, ctx);
    const copied = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    storeByte(R13, 0, R15, ctx);
    addImm(R13, 1, ctx);
    addImm(R14, 1, ctx);
    const copyNext = jmp(ctx);
    patchJump(copyNext, copy, ctx);
    patchJump(copied, ctx.instructs.length, ctx);
  }

  movImm(R15, 0, ctx);
  storeByte(R13, 0, R15, ctx);
  movReg(RAX, R12, ctx);
  return RAX;
}



/** Join path segments without prepending the process working directory. */
export function join(args: number, ctx: CompilerContext): number {
  return resolvePath(args, ctx, false);
}

/** Resolve path segments against the process working directory. */
export function resolve(args: number, ctx: CompilerContext): number {
  return resolvePath(args, ctx, true);
}
