import {
  readArgCount,
} from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import {
  addImm, addReg, cmp, cmpJccFalse, jccFalse, jmp, loadByteIndexed,
  movImm, movReg, patchJump, storeElem,
} from "../codegen/control-flow";
import { CMP_GE, CMP_LE, CMP_LT } from "../codegen/ops";
import { exitProcess } from "../codegen/syscall";
import type { OndeModule } from "../plugin";
import {
  apiBufferId, apiBufferLength, loadApiFloat64, loadApiInteger, loadApiValue, readApiNumber,
} from "../api-internal/arguments";
import { ARRAY_BUFFER_KIND, DATA_VIEW_KIND, clearApiResult, setApiResult } from "../api-internal/runtime";

const RAX = 0;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;
const RDX = 2;

function dataViewReceiver(args: number, ctx: CompilerContext): { id: number; length: number } {
  if (readArgCount(args, ctx) < 1)
    throw new TypeError("DataView method requires a receiver");
  const id = apiBufferId(args, 0, ctx);
  if (id === undefined || ctx.arrayVars[id] !== DATA_VIEW_KIND ||
      ctx.bufferSizes[id] !== 1)
    throw new TypeError("DataView method receiver is not a DataView");
  const length = ctx.bufferLengths[id];
  if (!Number.isSafeInteger(length) || length < 0 || !loadApiValue(R8, args, 0, ctx))
    throw new TypeError("DataView has invalid backing storage");
  return { id, length };
}

export function construct(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("DataView constructor requires one ArrayBuffer");
  const sourceId = apiBufferId(args, 0, ctx);
  if (sourceId === undefined || ctx.arrayVars[sourceId] !== ARRAY_BUFFER_KIND ||
      ctx.bufferSizes[sourceId] !== 1)
    throw new TypeError("DataView constructor requires an ArrayBuffer");
  const length = ctx.bufferLengths[sourceId];
  if (!Number.isSafeInteger(length) || length < 0 ||
      !loadApiValue(RAX, args, 0, ctx))
    throw new TypeError("DataView constructor received invalid ArrayBuffer storage");
  clearApiResult(ctx);
  setApiResult(ctx, DATA_VIEW_KIND, 1, false, length);
  return RAX;
}

export function getUint8(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 2)
    throw new TypeError("DataView.getUint8 accepts one byteOffset");
  const receiver = dataViewReceiver(args, ctx);
  if (!loadApiInteger(R9, args, 1, ctx))
    throw new TypeError("DataView.getUint8 byteOffset must be an integer");
  movImm(RDX, receiver.length, ctx);
  cmp({ reg: R9 }, { imm: 0 }, ctx);
  const negative = jccFalse(cmpJccFalse(CMP_GE), ctx);
  cmp({ reg: R9 }, { reg: RDX }, ctx);
  const outside = jccFalse(cmpJccFalse(CMP_LT), ctx);
  const valid = jmp(ctx);
  const failed = ctx.instructs.length;
  patchJump(negative, failed, ctx);
  patchJump(outside, failed, ctx);
  exitProcess(ctx, 1);
  patchJump(valid, ctx.instructs.length, ctx);
  clearApiResult(ctx);
  loadByteIndexed(RAX, R8, R9, ctx);
  return RAX;
}

function byteSwap64(register: number, ctx: CompilerContext): void {
  ctx.instructs.push(register >= 8 ? 0x49 : 0x48, 0x0f, 0xc8 + (register & 7));
}

export function setFloat64(args: number, ctx: CompilerContext): number {
  const count = readArgCount(args, ctx);
  if (count !== 3 && count !== 4)
    throw new TypeError("DataView.setFloat64 accepts byteOffset, value, and optional littleEndian");
  const receiver = dataViewReceiver(args, ctx);
  if (!loadApiInteger(R10, args, 1, ctx) || !loadApiFloat64(R9, args, 2, ctx))
    throw new TypeError("DataView.setFloat64 received an invalid offset or number");
  const littleEndian = count === 4 ? readApiNumber(args, 3, ctx) : 0;
  if (littleEndian !== 0 && littleEndian !== 1)
    throw new TypeError("DataView.setFloat64 littleEndian must be boolean");

  movImm(RDX, receiver.length, ctx);
  cmp({ reg: R10 }, { imm: 0 }, ctx);
  const negative = jccFalse(cmpJccFalse(CMP_GE), ctx);
  movReg(R11, R10, ctx);
  addImm(R11, 8, ctx);
  cmp({ reg: R11 }, { reg: RDX }, ctx);
  const outside = jccFalse(cmpJccFalse(CMP_LE), ctx);
  const valid = jmp(ctx);
  const failed = ctx.instructs.length;
  patchJump(negative, failed, ctx);
  patchJump(outside, failed, ctx);
  exitProcess(ctx, 1);
  patchJump(valid, ctx.instructs.length, ctx);

  if (littleEndian !== 1) byteSwap64(R9, ctx);
  movReg(R11, R8, ctx);
  addReg(R11, R10, ctx);
  storeElem(R11, 0, R9, 8, ctx);
  clearApiResult(ctx);
  movImm(RAX, 0, ctx);
  return RAX;
}

export function byteLength(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("DataView.byteLength requires a receiver");
  const id = apiBufferId(args, 0, ctx);
  if (id === undefined || ctx.arrayVars[id] !== DATA_VIEW_KIND)
    throw new TypeError("DataView.byteLength receiver is not a DataView");
  const length = apiBufferLength(args, 0, ctx);
  if (length === undefined) throw new TypeError("DataView has invalid byteLength metadata");
  clearApiResult(ctx);
  movImm(RAX, length, ctx);
  return RAX;
}

export const api: OndeModule[] = [["DataView", "object", ["constructor", "getUint8", "setFloat64", "byteLength"],
  [construct, getUint8, setFloat64, byteLength]]];
