import { ARG_BYTE_BUFFER, ARG_LIST, ARG_NUMBER, ARG_STRING, readArgCount, readArgKind, readArgValue } from "../codegen/args";
import type { CompilerContext } from "../codegen/context";
import { movImm } from "../codegen/control-flow";
import { plugin } from "../plugin";

const RAX = 0;

// Array literals are represented by argument-list records. A raw register is
// intentionally not guessed: arrays, objects, and other runtime pointers do
// not yet carry a distinguishable runtime tag in the machine representation.
export function isArray(args: number, ctx: CompilerContext): number {
  if ((readArgCount(args, ctx) ?? 0) === 0) {
    movImm(RAX, 0, ctx);
    return RAX;
  }
  const kind = readArgKind(args, 0, ctx);
  if (kind === ARG_LIST) {
    movImm(RAX, 1, ctx);
    return RAX;
  }
  if (kind === ARG_NUMBER || kind === ARG_STRING || kind === ARG_BYTE_BUFFER) {
    movImm(RAX, 0, ctx);
    return RAX;
  }
  const value = readArgValue(args, 0, ctx);
  if (kind === undefined || value === undefined)
    throw new TypeError("Array.isArray requires exactly one supported argument");
  throw new TypeError("Array.isArray cannot distinguish runtime array and object pointers yet");
}

plugin({
  name: "array",
  setup(build) {
    build.module("Array", "object", { isArray });
  },
});
