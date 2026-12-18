import {
  ARG_ARRAY, ARG_ARGV_INDEX, ARG_BYTE_BUFFER, ARG_CSTRING_REGISTER,
  ARG_FLOAT_REGISTER, ARG_TYPED_BUFFER, ARG_LIST, ARG_NUMBER, ARG_OBJECT,
  ARG_REGISTER, ARG_STRING, readArgCount, readArgKind, readArgListSlot, readArgValue, readU32,
} from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import { movImm } from "../codegen/control-flow";
import { runtimeArrayIdentityCheck } from "../codegen/runtime-array-registry";
import { plugin } from "../plugin";

const RAX = 0;

// Array literals and bindings with known array storage retain their kind in
// the call-argument table. Unknown runtime pointers are never guessed.
export function isArray(args: number, ctx: CompilerContext): number {
  const count = readArgCount(args, ctx);
  if (count === undefined)
    throw new TypeError("Array.isArray received an invalid argument list");
  if (count === 0) {
    movImm(RAX, 0, ctx);
    return RAX;
  }

  const kind = readArgKind(args, 0, ctx);
  if (kind === ARG_LIST) {
    const slot = readArgListSlot(args, 0, ctx);
    const value = slot === undefined ? undefined : readU32(ctx.argVals, slot);
    if (value === undefined || readArgCount(value, ctx) === undefined)
      throw new TypeError("Array.isArray received an invalid array literal");
    movImm(RAX, 1, ctx);
    return RAX;
  }
  if (kind === ARG_ARRAY) {
    const value = readArgValue(args, 0, ctx);
    const length = value === undefined ? undefined : ctx.bufferLengths[value];
    if (value === undefined || ctx.arrayVars[value] !== 1 ||
        ctx.bufferSizes[value] !== 8 || typeof length !== "number" || !Number.isSafeInteger(length) || length < 0)
      throw new TypeError("Array.isArray received invalid array storage");
    movImm(RAX, 1, ctx);
    return RAX;
  }
  if (kind === ARG_NUMBER || kind === ARG_STRING || kind === ARG_CSTRING_REGISTER ||
      kind === ARG_ARGV_INDEX || kind === ARG_FLOAT_REGISTER || kind === ARG_BYTE_BUFFER ||
      kind === ARG_TYPED_BUFFER || kind === ARG_OBJECT) {
    movImm(RAX, 0, ctx);
    return RAX;
  }

  const value = readArgValue(args, 0, ctx);
  if (kind === ARG_REGISTER && value !== undefined) {
    runtimeArrayIdentityCheck(value, ctx);
    return RAX;
  }
  const detail = typeof ctx.sourcePluginCallDebug === "string"
    ? ` (${ctx.sourcePluginCallDebug})` : "";
  if (kind === undefined || value === undefined)
    throw new TypeError(`Array.isArray cannot classify an unsupported argument${detail}`);
  throw new TypeError(`Array.isArray cannot classify an unknown runtime value yet${detail}`);
}

plugin({
  name: "array",
  modules: [{
    specifier: "Array",
    loader: "object",
    memberNames: ["isArray"],
    memberFunctions: [isArray],
  }],
});
