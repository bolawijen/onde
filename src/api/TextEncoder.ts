import {
  ARG_ARGV_INDEX, ARG_CSTRING_REGISTER, ARG_STRING,
  readArgCount, readArgKind, readArgValue, readArgString,
} from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, loadByteIndexed, movImm, movReg,
  patchJump, popReg, pushReg, storeElem, storeElemIndexed,
} from "../codegen/control-flow";
import { stringAddr } from "../codegen/tables";
import { bunArg } from "../codegen/calls";
import { CMP_LT, CMP_NE } from "../codegen/ops";
import { mmapRegister } from "../codegen/syscall";
import type { OndeModule } from "../plugin";
import { setApiResult, TEXT_ENCODER_KIND, BYTE_ARRAY_KIND } from "../api-internal/runtime";

const RAX = 0;
const R8 = 8;
const R10 = 10;
const R11 = 11;
const BYTE_SCRATCH = 1;

export function construct(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 0)
    throw new TypeError("TextEncoder constructor accepts no arguments");
  movImm(RAX, 0, ctx);
  setApiResult(ctx, TEXT_ENCODER_KIND);
  return RAX;
}

function emitEncode(dest: number, source: number, ctx: CompilerContext): boolean {
  if (source === RAX || source === BYTE_SCRATCH || source === R10 || source === R11) return false;
  pushReg(source, ctx);
  movImm(R10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(R11, source, R10, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  const scanned = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(scanned, ctx.instructs.length, ctx);

  // Allocate a 16-byte array header followed by its UTF-8 payload.
  pushReg(R10, ctx);
  addImm(R10, 16, ctx);
  mmapRegister(R10, RAX, ctx);
  popReg(R10, ctx);
  popReg(source, ctx);
  storeElem(RAX, -8, R10, 8, ctx);
  addImm(RAX, 16, ctx);

  movImm(R11, 0, ctx);
  const copy = ctx.instructs.length;
  cmp({ reg: R11 }, { reg: R10 }, ctx);
  const copied = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByteIndexed(BYTE_SCRATCH, source, R11, ctx);
  storeElemIndexed(RAX, R11, BYTE_SCRATCH, 1, ctx);
  addImm(R11, 1, ctx);
  patchJump(jmp(ctx), copy, ctx);
  patchJump(copied, ctx.instructs.length, ctx);
  storeElem(RAX, -16, R10, 8, ctx);
  if (dest !== RAX) movReg(dest, RAX, ctx);
  return true;
}

export function encode(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 2)
    throw new TypeError("TextEncoder.encode requires one string");
  const kind = readArgKind(args, 1, ctx);
  const value = readArgValue(args, 1, ctx);
  let source: number;
  if (kind === ARG_STRING) {
    const text = readArgString(args, 1, ctx);
    if (text === undefined) throw new TypeError("TextEncoder.encode received an invalid string");
    stringAddr(R8, text, ctx);
    source = R8;
  } else if (kind === ARG_CSTRING_REGISTER && value !== undefined) {
    source = value;
  } else if (kind === ARG_ARGV_INDEX && value !== undefined) {
    bunArg(R8, value, ctx);
    source = R8;
  } else {
    throw new TypeError("TextEncoder.encode requires a string literal or runtime string");
  }
  if (!emitEncode(RAX, source, ctx))
    throw new TypeError("TextEncoder.encode could not lower its input register");
  setApiResult(ctx, BYTE_ARRAY_KIND, 1, false, 0);
  return RAX;
}

export const api: OndeModule[] = [["TextEncoder", "object", ["constructor", "encode"], [construct, encode]]];
