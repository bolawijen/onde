import {
  readArgCount, readArgNumber,
} from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import { movImm } from "../codegen/control-flow";
import { mmapPreservingRegisters } from "../codegen/syscall";
import type { OndeModule } from "../plugin";
import { apiBufferId } from "../api-internal/arguments";
import { ARRAY_BUFFER_KIND, clearApiResult, setApiResult } from "../api-internal/runtime";

const RAX = 0;

export function construct(args: number, ctx: CompilerContext): number {
  const count = readArgCount(args, ctx);
  if (count !== 0 && count !== 1)
    throw new TypeError("ArrayBuffer constructor accepts at most one byteLength");
  const length = count === 0 ? 0 : readArgNumber(args, 0, ctx);
  if (length === undefined || !Number.isSafeInteger(length) ||
      length < 0 || length > 0x7ffff000)
    throw new RangeError("ArrayBuffer byteLength must be a fixed non-negative safe integer");
  clearApiResult(ctx);
  mmapPreservingRegisters(Math.max(1, length), RAX, ctx);
  setApiResult(ctx, ARRAY_BUFFER_KIND, 1, false, length);
  return RAX;
}

export function byteLength(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("ArrayBuffer.byteLength requires a receiver");
  const id = apiBufferId(args, 0, ctx);
  if (id === undefined || ctx.arrayVars[id] !== ARRAY_BUFFER_KIND)
    throw new TypeError("ArrayBuffer.byteLength receiver is not an ArrayBuffer");
  const length = ctx.bufferLengths[id];
  if (!Number.isSafeInteger(length) || length < 0)
    throw new TypeError("ArrayBuffer has invalid byteLength metadata");
  clearApiResult(ctx);
  movImm(RAX, length, ctx);
  return RAX;
}

export const api: OndeModule[] = [["ArrayBuffer", "object", ["constructor", "byteLength"], [construct, byteLength]]];
