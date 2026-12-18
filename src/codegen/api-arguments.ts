import {
  ARG_ARGV_INDEX, ARG_ARRAY, ARG_BYTE_BUFFER, ARG_CSTRING_REGISTER,
  ARG_FLOAT_REGISTER, ARG_NUMBER, ARG_OBJECT, ARG_REGISTER, ARG_STRING, ARG_TYPED_BUFFER,
  readArgKind, readArgNumber, readArgString, readArgValue,
} from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import { readNameLocation } from "../name";
import { loadNameLocation } from "../codegen/local-storage";
import { stringAddr } from "../codegen/tables";
import { bunArg } from "../codegen/calls";
import {
  cvtsi2sd, movFloatImm, movImm, movQRegFromXmm, movReg,
} from "../codegen/control-flow";

export function loadApiValue(
  dest: number, args: number, index: number, ctx: CompilerContext,
): boolean {
  const kind = readArgKind(args, index, ctx);
  if (kind === ARG_NUMBER) {
    const value = readArgNumber(args, index, ctx);
    if (value === undefined || !Number.isFinite(value)) return false;
    if (Number.isSafeInteger(value)) movImm(dest, value, ctx);
    else movFloatImm(dest, value, ctx);
    return true;
  }
  if (kind === ARG_STRING) {
    const value = readArgString(args, index, ctx);
    if (value === undefined) return false;
    stringAddr(dest, value, ctx);
    return true;
  }
  if (kind === ARG_REGISTER || kind === ARG_FLOAT_REGISTER || kind === ARG_CSTRING_REGISTER) {
    const value = readArgValue(args, index, ctx);
    if (value === undefined) return false;
    if (dest !== value) movReg(dest, value, ctx);
    return true;
  }
  if (kind === ARG_ARGV_INDEX) {
    const value = readArgValue(args, index, ctx);
    if (value === undefined) return false;
    bunArg(dest, value, ctx);
    return true;
  }
  if (kind === ARG_BYTE_BUFFER || kind === ARG_TYPED_BUFFER || kind === ARG_ARRAY || kind === ARG_OBJECT) {
    const id = readArgValue(args, index, ctx);
    const location = id === undefined ? undefined : readNameLocation(id, ctx);
    if (!location) return false;
    loadNameLocation(dest, location, ctx.functionFrame ?? undefined, ctx);
    return true;
  }
  return false;
}

export function apiBufferId(args: number, index: number, ctx: CompilerContext): number | undefined {
  const kind = readArgKind(args, index, ctx);
  if (kind !== ARG_BYTE_BUFFER && kind !== ARG_TYPED_BUFFER) return undefined;
  const id = readArgValue(args, index, ctx);
  return id !== undefined && id >= 0 ? id : undefined;
}

export function apiBufferLength(args: number, index: number, ctx: CompilerContext): number | undefined {
  const id = apiBufferId(args, index, ctx);
  if (id === undefined) return undefined;
  const length = ctx.bufferLengths[id];
  return Number.isSafeInteger(length) && length >= 0 ? length : undefined;
}

export function readApiNumber(args: number, index: number, ctx: CompilerContext): number | undefined {
  if (readArgKind(args, index, ctx) !== ARG_NUMBER) return undefined;
  return readArgNumber(args, index, ctx);
}

export function loadApiInteger(
  dest: number, args: number, index: number, ctx: CompilerContext,
): boolean {
  const kind = readArgKind(args, index, ctx);
  if (kind === ARG_NUMBER) {
    const value = readArgNumber(args, index, ctx);
    if (value === undefined || !Number.isSafeInteger(value)) return false;
    movImm(dest, value, ctx);
    return true;
  }
  if (kind === ARG_REGISTER) {
    const value = readArgValue(args, index, ctx);
    if (value === undefined) return false;
    if (dest !== value) movReg(dest, value, ctx);
    return true;
  }
  return false;
}

export function loadApiFloat64(
  dest: number, args: number, index: number, ctx: CompilerContext,
): boolean {
  const kind = readArgKind(args, index, ctx);
  if (kind === ARG_NUMBER) {
    const value = readArgNumber(args, index, ctx);
    if (value === undefined || !Number.isFinite(value)) return false;
    movFloatImm(dest, value, ctx);
    return true;
  }
  const source = readArgValue(args, index, ctx);
  if (source === undefined) return false;
  if (kind === ARG_FLOAT_REGISTER) {
    if (dest !== source) movReg(dest, source, ctx);
    return true;
  }
  if (kind !== ARG_REGISTER) return false;
  cvtsi2sd(0, source, ctx);
  movQRegFromXmm(dest, 0, ctx);
  return true;
}
