import type { CompilerContext } from "./context";
import { isNameVarRegister, readInternText } from "../name";
import { Bytes } from "../bytes";

export const ARG_UNSUPPORTED = 0;
export const ARG_NUMBER = 1;
export const ARG_STRING = 2;
export const ARG_REGISTER = 3;
export const ARG_LIST = 4;
export const ARG_CSTRING_REGISTER = 5;
export const ARG_BYTE_BUFFER = 6;
export const ARG_ARGV_INDEX = 7;
export const ARG_FLOAT_REGISTER = 8;
export const ARG_ARRAY = 9;
export const ARG_OBJECT = 10;
export const ARG_TYPED_BUFFER = 11;

function isArrayStorage(value: unknown): value is unknown[] {
  if (typeof value !== "object" || value === null) return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, "length");
  return descriptor !== undefined && "value" in descriptor &&
    descriptor.writable === true && descriptor.enumerable === false &&
    descriptor.configurable === false &&
    Number.isSafeInteger(descriptor.value) && descriptor.value >= 0;
}

export function writeU32(bytes: Bytes, index: number, value: number): void {
  if (!(bytes instanceof Bytes))
    throw new TypeError("u32 write requires Bytes storage");
  if (!Number.isSafeInteger(index) || index < 0)
    throw new RangeError(`u32 index out of range: ${index}`);
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0xffffffff)
    throw new RangeError(`u32 value out of range: ${value}`);
  const offset = index * 4;
  if (!Number.isSafeInteger(offset + 4)) throw new RangeError(`u32 offset out of range: ${offset}`);
  if (!Number.isSafeInteger(bytes.length) || bytes.length < 0)
    throw new RangeError("u32 write encountered invalid logical length");
  if (!(bytes.buffer instanceof Uint8Array))
    throw new RangeError("u32 write encountered invalid backing storage");
  if (bytes.buffer.length < bytes.length)
    throw new RangeError("u32 write encountered truncated backing storage");
  while (bytes.length < offset + 4) Bytes.prototype.push.call(bytes, 0);
  bytes.buffer[offset]     = value & 0xff;
  bytes.buffer[offset + 1] = (value >>> 8) & 0xff;
  bytes.buffer[offset + 2] = (value >>> 16) & 0xff;
  bytes.buffer[offset + 3] = (value >>> 24) & 0xff;
}

export function readU32(bytes: CompilerContext["argVals"], index: number): number | undefined {
  if (!(bytes instanceof Bytes)) return undefined;
  if (!Number.isSafeInteger(index) || index < 0) return undefined;
  const offset = index * 4;
  if (!Number.isSafeInteger(offset + 4) || !Number.isSafeInteger(bytes.length) ||
      bytes.length < 0 || bytes.length < offset + 4 ||
      !(bytes.buffer instanceof Uint8Array) || bytes.buffer.length < bytes.length) return undefined;
  return (bytes.getUint8(offset) | (bytes.getUint8(offset + 1) << 8) |
    (bytes.getUint8(offset + 2) << 16) | (bytes.getUint8(offset + 3) << 24)) >>> 0;
}

function assertArrayAppendable(array: unknown[], label: string): void {
  const length = array.length;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(array, "length");
  let prototype = Object.getPrototypeOf(array);
  while (prototype !== null && !Object.prototype.hasOwnProperty.call(prototype, length))
    prototype = Object.getPrototypeOf(prototype);
  const inherited = prototype === null ? undefined : Object.getOwnPropertyDescriptor(prototype, length);
  if (lengthDescriptor?.writable !== true ||
      !Object.isExtensible(array) ||
      inherited !== undefined && (!("value" in inherited) || inherited.writable !== true))
    throw new RangeError(`invalid ${label} storage`);
}

export function writeArgList(count: number, ctx: CompilerContext): number {
  const callArgStarts = ctx.callArgStarts;
  const callArgCounts = ctx.callArgCounts;
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`argument count out of range: ${count}`);
  if (!isArrayStorage(callArgStarts) || !isArrayStorage(callArgCounts) ||
      callArgStarts.length !== callArgCounts.length)
    throw new RangeError("invalid argument-list metadata storage");
  for (const bytes of [ctx.argKinds, ctx.argVals]) {
    if (!(bytes instanceof Bytes) || !Number.isSafeInteger(bytes.length) || bytes.length < 0 ||
        !(bytes.buffer instanceof Uint8Array) || bytes.buffer.length < bytes.length)
      throw new RangeError("invalid argument-list byte storage");
  }
  const end = ctx.argKinds.length + count;
  if (!Number.isSafeInteger(end) || !Number.isSafeInteger(end * 4))
    throw new RangeError("argument-list capacity out of range");
  if (ctx.argVals.length !== ctx.argKinds.length * 4)
    throw new RangeError("argument-list byte storage is misaligned");
  const id = callArgStarts.length;
  assertArrayAppendable(callArgStarts, "argument-list metadata");
  assertArrayAppendable(callArgCounts, "argument-list metadata");
  Array.prototype.push.call(callArgStarts, ctx.argKinds.length);
  Array.prototype.push.call(callArgCounts, count);
  for (let i = 0; i < count; i++) {
    Bytes.prototype.push.call(ctx.argKinds, ARG_UNSUPPORTED);
    writeU32(ctx.argVals, ctx.argKinds.length - 1, 0);
  }
  return id;
}

export function writeArg(list: number, index: number, kind: number, value: number, ctx: CompilerContext): void {
  if (!Number.isSafeInteger(index) || index < 0 || index >= (readArgCount(list, ctx) ?? -1))
    throw new RangeError(`argument index out of range: list=${list}, index=${index}`);
  if (kind !== ARG_NUMBER && kind !== ARG_STRING && kind !== ARG_REGISTER && kind !== ARG_LIST &&
      kind !== ARG_CSTRING_REGISTER && kind !== ARG_BYTE_BUFFER && kind !== ARG_ARGV_INDEX && kind !== ARG_FLOAT_REGISTER && kind !== ARG_ARRAY && kind !== ARG_OBJECT && kind !== ARG_TYPED_BUFFER)
    throw new RangeError(`invalid argument kind: ${kind}`);
  if ((kind === ARG_NUMBER && typeof value !== "number") || (kind !== ARG_NUMBER && !Number.isSafeInteger(value)))
    throw new RangeError(`argument payload has an invalid numeric value: ${value}`);
  if (kind !== ARG_NUMBER && (value < 0 || value > 0xffffffff))
    throw new RangeError(`argument payload out of range: ${value}`);
  if (kind === ARG_STRING && value >= ctx.internStarts.length)
    throw new RangeError(`string argument id out of range: ${value}`);
  if ((kind === ARG_BYTE_BUFFER && ctx.bufferSizes[value] !== 1 || kind === ARG_TYPED_BUFFER && (ctx.bufferSizes[value] === undefined || ctx.bufferSizes[value] === 1 || ctx.bufferSizes[value] === 8 && ctx.arrayVars[value] === 1)) || (kind === ARG_BYTE_BUFFER || kind === ARG_TYPED_BUFFER) && ctx.bufferLengths[value] === undefined)
    throw new RangeError(`byte buffer argument id out of range: ${value}`);
  if (kind === ARG_ARGV_INDEX && (!Number.isInteger(value) || value < 2))
    throw new RangeError(`Bun.argv index out of range: ${value}`);
  if ((kind === ARG_REGISTER || kind === ARG_FLOAT_REGISTER || kind === ARG_CSTRING_REGISTER) && !isNameVarRegister(value))
    throw new RangeError(`register argument out of range: ${value}`);
  if (kind === ARG_LIST && readArgCount(value, ctx) === undefined)
    throw new RangeError(`argument list id out of range: ${value}`);
  if (kind === ARG_ARRAY) {
    const length = ctx.bufferLengths[value];
    if (ctx.arrayVars[value] !== 1 || ctx.bufferSizes[value] !== 8 ||
        typeof length !== "number" || !Number.isSafeInteger(length) || length < 0)
      throw new RangeError(`array argument id out of range: ${value}`);
  }
  if (kind === ARG_NUMBER && !isArrayStorage(ctx.argNumbers))
    throw new RangeError("invalid argument-number storage");
  const slot = ctx.callArgStarts[list] + index;
  if (kind === ARG_NUMBER) {
    const descriptor = Object.getOwnPropertyDescriptor(ctx.argNumbers, slot);
    const lengthDescriptor = Object.getOwnPropertyDescriptor(ctx.argNumbers, "length");
    let prototype = Object.getPrototypeOf(ctx.argNumbers);
    while (prototype !== null && !Object.prototype.hasOwnProperty.call(prototype, slot))
      prototype = Object.getPrototypeOf(prototype);
    const inheritedDescriptor = prototype === null
      ? undefined
      : Object.getOwnPropertyDescriptor(prototype, slot);
    if (descriptor
      ? !("value" in descriptor) || descriptor.writable !== true
      : !Object.isExtensible(ctx.argNumbers) ||
        lengthDescriptor?.writable !== true && slot >= ctx.argNumbers.length ||
        inheritedDescriptor !== undefined &&
          (!("value" in inheritedDescriptor) || inheritedDescriptor.writable !== true))
      throw new RangeError("invalid argument-number storage");
  }
  ctx.argKinds.buffer[slot] = kind;
  if (kind === ARG_NUMBER) {
    // Keep numeric arguments in the full-width number SoA. The U32 lane is
    // only a compact mirror when representable; use a sentinel otherwise.
    ctx.argNumbers[slot] = value;
    writeU32(ctx.argVals, slot,
      Number.isInteger(value) && value >= -0x80000000 && value <= 0xffffffff ? value : 0);
  } else {
    writeU32(ctx.argVals, slot, value);
  }
}

export function readArgCount(list: number, ctx: CompilerContext): number | undefined {
  if (!isArrayStorage(ctx.callArgStarts) || !isArrayStorage(ctx.callArgCounts) ||
      ctx.callArgStarts.length !== ctx.callArgCounts.length ||
      !Number.isSafeInteger(list) || list < 0 ||
      list >= ctx.callArgStarts.length || list >= ctx.callArgCounts.length)
    return undefined;
  const startDescriptor = Object.getOwnPropertyDescriptor(ctx.callArgStarts, list);
  const countDescriptor = Object.getOwnPropertyDescriptor(ctx.callArgCounts, list);
  if (!startDescriptor || !("value" in startDescriptor) ||
      !countDescriptor || !("value" in countDescriptor))
    return undefined;
  const start = startDescriptor.value;
  const count = countDescriptor.value;
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(count) || count < 0 ||
      !Number.isSafeInteger(ctx.argKinds.length) || ctx.argKinds.length < 0 ||
      !Number.isSafeInteger(ctx.argVals.length) || ctx.argVals.length < 0 ||
      !(ctx.argKinds instanceof Bytes) || !(ctx.argVals instanceof Bytes) ||
      !(ctx.argKinds.buffer instanceof Uint8Array) || !(ctx.argVals.buffer instanceof Uint8Array) ||
      ctx.argVals.length !== ctx.argKinds.length * 4 ||
      start + count > ctx.argKinds.length || (start + count) * 4 > ctx.argVals.length ||
      ctx.argKinds.buffer.length < ctx.argKinds.length || ctx.argVals.buffer.length < ctx.argVals.length)
    return undefined;
  return count;
}

function argSlot(list: number, index: number, ctx: CompilerContext): number | undefined {
  const count = readArgCount(list, ctx);
  if (count === undefined || !Number.isSafeInteger(index) || index < 0 || index >= count) return undefined;
  return ctx.callArgStarts[list] + index;
}

export function readArgKind(list: number, index: number, ctx: CompilerContext): number | undefined {
  const slot = argSlot(list, index, ctx);
  return slot === undefined ? undefined : ctx.argKinds.getUint8(slot);
}

export function readArgValue(list: number, index: number, ctx: CompilerContext): number | undefined {
  const slot = argSlot(list, index, ctx);
  if (slot === undefined) return undefined;
  const kind = ctx.argKinds.getUint8(slot);
  if (kind === ARG_NUMBER) {
    if (!isArrayStorage(ctx.argNumbers)) return undefined;
    const value = ctx.argNumbers[slot];
    return typeof value === "number" ? value : undefined;
  }
  if (kind !== ARG_STRING && kind !== ARG_REGISTER && kind !== ARG_LIST && kind !== ARG_CSTRING_REGISTER && kind !== ARG_BYTE_BUFFER && kind !== ARG_ARGV_INDEX && kind !== ARG_FLOAT_REGISTER && kind !== ARG_ARRAY && kind !== ARG_OBJECT && kind !== ARG_TYPED_BUFFER) return undefined;
  return readU32(ctx.argVals, slot);
}

export function readArgListSlot(list: number, index: number, ctx: CompilerContext): number | undefined {
  const slot = argSlot(list, index, ctx);
  return slot === undefined || ctx.argKinds.getUint8(slot) !== ARG_LIST ? undefined : slot;
}

export function readArgNumber(list: number, index: number, ctx: CompilerContext): number | undefined {
  const slot = argSlot(list, index, ctx);
  if (slot === undefined || ctx.argKinds.getUint8(slot) !== ARG_NUMBER ||
      !isArrayStorage(ctx.argNumbers)) return undefined;
  const value = ctx.argNumbers[slot];
  return typeof value === "number" ? value : undefined;
}

export function readArgString(list: number, index: number, ctx: CompilerContext): string | undefined {
  const value = readArgValue(list, index, ctx);
  if (readArgKind(list, index, ctx) !== ARG_STRING || value === undefined) return undefined;
  return readInternText(value, ctx);
}
