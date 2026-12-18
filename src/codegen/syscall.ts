import type { CompilerContext } from "./context";
import { cmp, jccFalse, movImm, movReg, patchJump, popReg, pushReg } from "./control-flow";
import { emitRuntimeException } from "./runtime-exception";
import { isNameVarRegister } from "../name";

export const SYS_READ          = 0x00;
export const SYS_WRITE         = 0x01;
export const SYS_OPEN          = 0x02;
export const SYS_CLOSE         = 0x03;
export const SYS_ACCESS        = 0x15;
export const SYS_LSEEK         = 0x08;
export const SYS_MMAP          = 0x09;
export const SYS_MUNMAP        = 0x0B;
export const SYS_WRITEV        = 0x14;
export const SYS_EXIT          = 0x3C;
export const SYS_CHMOD         = 0x5A;
export const SYS_CLOCK_GETTIME = 0xE4;
export const SYS_EXECVE        = 0x3B;
export const SYS_GETCWD        = 0x4F;

// mmap protection flags
export const PROT_NONE  = 0x0;
export const PROT_READ  = 0x1;
export const PROT_WRITE = 0x2;
export const PROT_EXEC  = 0x4;

// mmap map flags
export const MAP_SHARED    = 0x01;
export const MAP_PRIVATE   = 0x02;
export const MAP_ANONYMOUS = 0x20;

// POSIX clocks
export const CLOCK_REALTIME  = 0;
export const CLOCK_MONOTONIC = 1;

// ─── core runtime ────────────────────────────────────────────────────────
// The two syscall sequences the compiler core itself relies on. Extensions
// build their surface on top of these, so both stay available no matter which
// extensions are enabled.

const REG_R12 = 12;
const PROT_RW = PROT_READ | PROT_WRITE;
const MAP_ANON_PRIVATE = MAP_PRIVATE | MAP_ANONYMOUS;

// Linux x86-64 reserves only -4095..-1 for syscall errors. Checking the
// unsigned boundary avoids treating every negative RAX value as errno.
export function checkSyscallResult(ctx: CompilerContext, cleanup?: () => void): void {
  cmp({ reg: 0 }, { imm: -4095 }, ctx);
  const success = jccFalse(0x82, ctx); // jb: unsigned RAX < -4095 means no errno
  if (cleanup) cleanup();
  emitRuntimeException(ctx);
  patchJump(success, ctx.instructs.length, ctx);
}
// Sizes are passed through `mov esi, imm32`; keep requested allocations within
// a conservative positive signed-32-bit limit.
export const MAX_MMAP_SIZE = 0x7ffff000;


/** Anonymous mmap whose byte length is held in a runtime register. */
export function mmapRegister(sizeRegister: number, dest: number, ctx: CompilerContext): void {
  if (!Number.isInteger(sizeRegister) || sizeRegister < 0 || sizeRegister > 15 ||
      !Number.isInteger(dest) || dest < 0 || dest > 15) return;

  ctx.instructs[ctx.instructs.length] = 0xb8;
  ctx.instructs[ctx.instructs.length] = SYS_MMAP;
  ctx.instructs[ctx.instructs.length] = 0;
  ctx.instructs[ctx.instructs.length] = 0;
  ctx.instructs[ctx.instructs.length] = 0;
  ctx.instructs[ctx.instructs.length] = 0x31;
  ctx.instructs[ctx.instructs.length] = 0xff;
  movReg(6, sizeRegister, ctx);
  movImm(2, PROT_RW, ctx);
  movImm(10, MAP_ANON_PRIVATE, ctx);
  movImm(8, -1, ctx);
  movImm(9, 0, ctx);
  ctx.instructs[ctx.instructs.length] = 0x0f;
  ctx.instructs[ctx.instructs.length] = 0x05;
  checkSyscallResult(ctx);
  if (dest !== 0) movReg(dest, 0, ctx);
}

// exit(code): mov eax, SYS_exit ; mov edi, code ; syscall
export function exitProcess(ctx: CompilerContext, code = 0): void {
  if (!Number.isSafeInteger(code)) return;
  ctx.instructs[ctx.instructs.length] = 0xb8;
  ctx.instructs[ctx.instructs.length] = SYS_EXIT;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  if ((code & 0xff) === 0) {
    ctx.instructs[ctx.instructs.length] = 0x31;
    ctx.instructs[ctx.instructs.length] = 0xff;
  }
  if ((code & 0xff) !== 0) {
    ctx.instructs[ctx.instructs.length] = 0xbf;
    ctx.instructs[ctx.instructs.length] = code & 0xff;
    ctx.instructs[ctx.instructs.length] = 0;
    ctx.instructs[ctx.instructs.length] = 0;
    ctx.instructs[ctx.instructs.length] = 0;
  }
  ctx.instructs[ctx.instructs.length] = 0x0f;
  ctx.instructs[ctx.instructs.length] = 0x05;
}

export function exitProcessReg(reg: number, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || !isNameVarRegister(reg)) return;
  ctx.instructs[ctx.instructs.length] = 0xb8;
  ctx.instructs[ctx.instructs.length] = SYS_EXIT;
  ctx.instructs[ctx.instructs.length] = 0;
  ctx.instructs[ctx.instructs.length] = 0;
  ctx.instructs[ctx.instructs.length] = 0;
  movReg(7, reg, ctx);
  ctx.instructs[ctx.instructs.length] = 0x0f;
  ctx.instructs[ctx.instructs.length] = 0x05;
}

// Anonymous mmap of `size` zero-filled bytes; the base address comes back in
// rax and is parked in `dest`. addr = NULL, fd = -1, offset = 0, so the kernel
// picks the address.
// Constructor allocations can be evaluated while earlier call arguments are
// still held in ABI registers. mmap clobbers the SysV volatile set, so keep
// every live volatile value except the destination across the syscall.
export function mmapPreservingRegisters(size: number, dest: number, ctx: CompilerContext): void {
  const candidates = [0, 1, 2, 6, 7, 8, 9, 10, 11];
  const registers: number[] = [];
  for (let index = 0; index < candidates.length; index++) {
    const register = candidates[index];
    if (register !== dest) registers[registers.length] = register;
  }
  for (let index = 0; index < registers.length; index++) pushReg(registers[index], ctx);
  mmap(size, dest, ctx);
  for (let index = registers.length - 1; index >= 0; index--)
    popReg(registers[index], ctx);
}

export function mmap(size: number, dest: number, ctx: CompilerContext): void {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_MMAP_SIZE) return;
  ctx.instructs[ctx.instructs.length] = 0xb8;
  ctx.instructs[ctx.instructs.length] = SYS_MMAP;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x31;
  ctx.instructs[ctx.instructs.length] = 0xff;
  ctx.instructs[ctx.instructs.length] = 0xbe;
  ctx.instructs[ctx.instructs.length] = size & 0xff;
  ctx.instructs[ctx.instructs.length] = (size >> 8) & 0xff;
  ctx.instructs[ctx.instructs.length] = (size >> 16) & 0xff;
  ctx.instructs[ctx.instructs.length] = (size >> 24) & 0xff;
  ctx.instructs[ctx.instructs.length] = 0xba;
  ctx.instructs[ctx.instructs.length] = PROT_RW;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x41;
  ctx.instructs[ctx.instructs.length] = 0xba;
  ctx.instructs[ctx.instructs.length] = MAP_ANON_PRIVATE;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x00;
  ctx.instructs[ctx.instructs.length] = 0x49;
  ctx.instructs[ctx.instructs.length] = 0xc7;
  ctx.instructs[ctx.instructs.length] = 0xc0;
  ctx.instructs[ctx.instructs.length] = 0xff;
  ctx.instructs[ctx.instructs.length] = 0xff;
  ctx.instructs[ctx.instructs.length] = 0xff;
  ctx.instructs[ctx.instructs.length] = 0xff;
  ctx.instructs[ctx.instructs.length] = 0x45;
  ctx.instructs[ctx.instructs.length] = 0x31;
  ctx.instructs[ctx.instructs.length] = 0xc9;
  ctx.instructs[ctx.instructs.length] = 0x0f;
  ctx.instructs[ctx.instructs.length] = 0x05;

  // Route Linux syscall errors through the active catch/finally stack.
  checkSyscallResult(ctx);

  if (dest === REG_R12) {
    ctx.instructs[ctx.instructs.length] = 0x49;
    ctx.instructs[ctx.instructs.length] = 0x89;
    ctx.instructs[ctx.instructs.length] = 0xc4;
  }
  if (dest !== REG_R12) movReg(dest, 0, ctx);               // mov dest, rax
}
