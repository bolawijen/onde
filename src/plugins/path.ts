import type { CompilerContext } from "../codegen/context";
import { plugin } from "../plugin";
import { ARG_ARGV_INDEX, ARG_CSTRING_REGISTER, readArgCount, readArgKind, readArgValue, readArgString } from "../codegen/args";
import { bunArg } from "../codegen/calls";
import { addImm, cmp, jccFalse, jmp, loadByte, movImm, movReg, storeByte, patchJump } from "../codegen/control-flow";
import { CmpOp } from "../codegen/ops";
import { cmpJccFalse } from "../codegen/control-flow";
import { movPatch } from "../codegen/patch";
import { SYS_GETCWD, mmap } from "../codegen/syscall";

const RAX = 0;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;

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
  const missing = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  movReg(R8, R10, ctx);
  const scan = ctx.instructs.length;
  loadByte(R11, R8, 0, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  const scanDone = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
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
  const empty = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
  loadByte(R11, R9, 0, ctx);
  cmp({ reg: R11 }, { imm: 0x2f }, ctx);
  const trimmed = jccFalse(cmpJccFalse(CmpOp.Eq), ctx);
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
  const foundSlash = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  cmp({ reg: R9 }, { reg: R10 }, ctx);
  const reachedInput = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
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


/**
 * Resolve a single path argument against the process working directory.
 * The result is an owned NUL-terminated buffer, so callers may safely pass it
 * to filesystem syscalls. This emitter intentionally supports one path
 * argument, which is the form used by the self-host entry point.
 */
export function resolve(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("path.resolve currently accepts exactly one path");

  const kind = readArgKind(args, 0, ctx);
  const value = readArgValue(args, 0, ctx);
  const path = readArgString(args, 0, ctx);
  const runtimePath = kind === ARG_ARGV_INDEX || kind === ARG_CSTRING_REGISTER;
  if (path === undefined && (!runtimePath || value === undefined ||
      kind === ARG_ARGV_INDEX && value < 2 ||
      kind === ARG_CSTRING_REGISTER && value < 0))
    throw new TypeError("path.resolve requires a string path");

  let pathOffset = -1;
  if (path !== undefined) {
    if (path.includes("\\0")) throw new TypeError("path.resolve path cannot contain a null byte");
    pathOffset = ctx.internPool.length;
    ctx.internPool.writeUtf8(path);
    ctx.internPool.push(0);
  }

  const R12 = 12; // output buffer
  const R13 = 13; // output cursor
  const R14 = 14; // input cursor
  const R15 = 15; // temporary byte
  const R8 = 8;
  mmap(4096, R12, ctx);

  if (pathOffset >= 0) movPatch(R14, pathOffset, ctx);
  else if (kind === ARG_ARGV_INDEX) bunArg(R14, value!, ctx);
  else movReg(R14, value!, ctx);

  // Absolute input paths already have their root. Relative paths are prefixed
  // with getcwd(); path components are copied as supplied.
  loadByte(R15, R14, 0, ctx);
  cmp({ reg: R15 }, { imm: 0x2f }, ctx);
  const absolute = jccFalse(cmpJccFalse(CmpOp.Eq), ctx);

  ctx.instructs.push(0xb8, SYS_GETCWD, 0, 0, 0);
  movReg(7, R12, ctx);
  movImm(6, 4096, ctx);
  ctx.instructs.push(0x0f, 0x05);
  cmp({ reg: 0 }, { imm: 0 }, ctx);
  const cwdOk = jccFalse(cmpJccFalse(CmpOp.Gt), ctx);
  ctx.instructs.push(0xbf, 1, 0, 0, 0, 0xb8, 0x3c, 0, 0, 0, 0x0f, 0x05);
  patchJump(cwdOk, ctx.instructs.length, ctx);

  movReg(R13, R12, ctx);
  const cwdScan = ctx.instructs.length;
  loadByte(R15, R13, 0, ctx);
  cmp({ reg: R15 }, { imm: 0 }, ctx);
  const cwdEnd = jccFalse(cmpJccFalse(CmpOp.Eq), ctx);
  addImm(R13, 1, ctx);
  const cwdNext = jmp(ctx);
  patchJump(cwdNext, cwdScan, ctx);
  patchJump(cwdEnd, ctx.instructs.length, ctx);
  // Append a separator unless cwd is root.
  cmp({ reg: R13 }, { reg: R12 }, ctx);
  const root = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  movImm(R15, 0x2f, ctx);
  storeByte(R13, 0, R15, ctx);
  addImm(R13, 1, ctx);
  const afterSlash = jmp(ctx);
  patchJump(root, ctx.instructs.length, ctx);
  patchJump(afterSlash, ctx.instructs.length, ctx);

  const copy = ctx.instructs.length;
  loadByte(R15, R14, 0, ctx);
  cmp({ reg: R15 }, { imm: 0 }, ctx);
  const copied = jccFalse(cmpJccFalse(CmpOp.Eq), ctx);
  storeByte(R13, 0, R15, ctx);
  addImm(R13, 1, ctx);
  addImm(R14, 1, ctx);
  const copyNext = jmp(ctx);
  patchJump(copyNext, copy, ctx);
  patchJump(copied, ctx.instructs.length, ctx);
  movImm(R15, 0, ctx);
  storeByte(R13, 0, R15, ctx);
  movReg(RAX, R12, ctx);
  const done = jmp(ctx);

  const absoluteTarget = ctx.instructs.length;
  patchJump(absolute, absoluteTarget, ctx);
  movReg(RAX, R14, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return RAX;
}

plugin({
  name: "path",
  setup(build) {
    build.module("path", "object", { basename, resolve });
  },
});
