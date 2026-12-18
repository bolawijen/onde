import type { CompilerContext } from "../codegen/context";
import { plugin } from "../plugin";
import { mmap, SYS_CLOCK_GETTIME, SYS_EXECVE } from "../codegen/syscall";
import { ARG_LIST, ARG_NUMBER, readArgCount, readArgKind, readArgNumber, readArgString, readArgValue } from "../codegen/args";
import { MAX_MMAP_SIZE } from "../codegen/syscall";
import { movPatch } from "../codegen/patch";
import { addImm, jccFalse, patchJump } from "../codegen/control-flow";
import { emitRuntimeException } from "../codegen/runtime-exception";

// Bun.mmap(size) — the Bun global namespace. Registered under both its module
// specifier ("bun") and the global name user code calls it through ("Bun").
const REG_RAX = 0;
const PAGE_SIZE = 4096;

export function mmap(argList: number, ctx: CompilerContext): number {
  const count = readArgCount(argList, ctx);
  if (count === undefined || count > 1) throw new TypeError("Bun.mmap accepts at most one size argument");
  const kind = readArgKind(argList, 0, ctx);
  if (count === 1 && kind !== ARG_NUMBER)
    throw new TypeError("Bun.mmap size must be a numeric literal");
  const requestedSize = count === 1 ? readArgNumber(argList, 0, ctx) : PAGE_SIZE;
  if (requestedSize === undefined || !Number.isSafeInteger(requestedSize) || requestedSize < 0 || requestedSize > MAX_MMAP_SIZE)
    throw new RangeError(`Bun.mmap size must be an integer in [0, ${MAX_MMAP_SIZE}]`);
  const size = requestedSize === 0 ? PAGE_SIZE : requestedSize;
  mmap(size, REG_RAX, ctx);
  return REG_RAX;
}

// Lower the compiler CLI's literal Bun.spawn call to execve. Replacing this
// process is equivalent here because the caller immediately exits with the
// spawned compiler's status; a failed exec returns 127 through rax.
export function spawn(argList: number, ctx: CompilerContext): number {
  const count = readArgCount(argList, ctx);
  const list = readArgKind(argList, 0, ctx) === ARG_LIST ? readArgValue(argList, 0, ctx) : undefined;
  if (count === undefined || count < 1 || count > 2 || list === undefined)
    throw new TypeError("Bun.spawn currently accepts a literal string argument array and optional options object");
  if (count === 2 && readArgKind(argList, 1, ctx) !== ARG_LIST)
    throw new TypeError("Bun.spawn options must be an object literal");

  const argc = readArgCount(list, ctx);
  if (argc === undefined || argc === 0) throw new TypeError("Bun.spawn requires a non-empty argument array");
  const offsets: number[] = [];
  for (let i = 0; i < argc; i++) {
    const value = readArgString(list, i, ctx);
    if (value === undefined) throw new TypeError("Bun.spawn arguments must be compile-time strings");
    if (value.includes("\0")) throw new TypeError("Bun.spawn arguments cannot contain null bytes");
    const _o = ctx.internPool.length; ctx.internPool.writeUtf8(value); ctx.internPool.push(0); offsets.push(_o);
  }

  // Preserve the current process environment: envp is just past argv's null.
  // A compiled function has a return address and four saved variable registers
  // between its frame pointer and the process-entry stack.
  const frame = ctx.localNames ? 40 : 0;
  if (frame) {
    ctx.instructs.push(0x48, 0x8b, 0x54, 0x24, frame, 0x48, 0x8d, 0x54, 0xd4, frame + 16);
  } else {
    ctx.instructs.push(0x48, 0x8b, 0x14, 0x24, 0x48, 0x8d, 0x54, 0xd4, 0x10);
  }
  ctx.instructs.push(0x6a, 0x00); // argv terminator
  for (let i = argc - 1; i >= 0; i--) {
    movPatch(0, offsets[i], ctx);
    ctx.instructs.push(0x50); // push rax
  }
  movPatch(7, offsets[0], ctx); // rdi = executable path
  ctx.instructs.push(
    0x48, 0x89, 0xe6,               // rsi = argv
    0xb8, SYS_EXECVE, 0, 0, 0,
    0x0f, 0x05,
    0xb8, 127, 0, 0, 0,             // execve only returns on failure
  );
  return REG_RAX;
}

export function nanoseconds(argList: number[], ctx: CompilerContext) {
  ctx.instructs.push(
    0x48, 0x83, 0xEC, 0x10,                   // sub  rsp, 16               ; ruang timespec {sec, nsec}
    0xB8, SYS_CLOCK_GETTIME, 0x00, 0x00, 0x00,// mov  eax, 228              ; SYS_clock_gettime
    0xBF, 0x01, 0x00, 0x00, 0x00,             // mov  edi, 1                ; CLOCK_MONOTONIC
    0x48, 0x89, 0xE6,                         // mov  rsi, rsp              ; &ts
    0x0F, 0x05,                               // syscall
  );
  // clock_gettime returns -errno in rax. Drop the temporary timespec before
  // transferring to catch/finally so the caller stack remains balanced.
  ctx.instructs.push(0x48, 0x85, 0xc0); // test rax, rax
  const success = jccFalse(0x89, ctx); // jns success
  addImm(4, 16, ctx);
  emitRuntimeException(ctx);
  patchJump(success, ctx.instructs.length, ctx);

  ctx.instructs.push(
    0x48, 0x8B, 0x04, 0x24,                   // mov  rax, [rsp]            ; tv_sec
    0x48, 0x69, 0xC0, 0x00, 0xCA, 0x9A, 0x3B, // imul rax, rax, 1000000000
    0x48, 0x03, 0x44, 0x24, 0x08,             // add  rax, [rsp+8]          ; + tv_nsec
    0x48, 0x83, 0xC4, 0x10                    // add  rsp, 16
  );
}

const memberNames = ["mmap", "spawn", "nanoseconds"];
const memberFunctions = [mmap, spawn, nanoseconds];

plugin({
  name: "bun",
  modules: [
    { specifier: "bun", loader: "object", memberNames, memberFunctions },
    { specifier: "Bun", loader: "object", memberNames, memberFunctions },
  ],
});
