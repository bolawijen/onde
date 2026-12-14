import type { CompilerContext } from "../codegen/context";
import { plugin } from "../plugin";
import { ARG_ARGV_INDEX, ARG_CSTRING_REGISTER, readArgCount, readArgKind, readArgValue } from "../codegen/args";
import { bunArg } from "../codegen/calls";
import { addImm, cmp, jccFalse, jmp, loadByte, movImm, movReg, storeByte, patchJump } from "../codegen/control-flow";
import { CmpOp } from "../codegen/ops";
import { cmpJccFalse } from "../codegen/control-flow";
import { movPatch } from "../codegen/patch";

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

plugin({
  name: "path",
  setup(build) {
    build.module("path", "object", { basename });
  },
});
