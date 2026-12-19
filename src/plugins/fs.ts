import type { CompilerContext } from "../codegen/context";
import { emitRuntimeException } from "../codegen/call-exceptions";
import { SYS_READ, SYS_OPEN, SYS_CLOSE, SYS_ACCESS, SYS_WRITE, SYS_CHMOD, SYS_WRITEV, SYS_LSEEK, SYS_MMAP, SYS_MUNMAP, SYS_GETDENTS64, PROT_READ, PROT_WRITE, MAP_PRIVATE, MAP_ANONYMOUS, MAX_MMAP_SIZE, checkSyscallResult, mmap, exitProcess } from "../codegen/syscall";
import { ARG_BYTE_BUFFER, ARG_CSTRING_REGISTER, ARG_REGISTER, ARG_NUMBER, ARG_LIST, ARG_STRING, readArgCount, readArgKind, readArgValue, readArgNumber, readArgString } from "../codegen/args";
import { addImm, addReg, cmp, cmpJccFalse, jccFalse, jmp, load, loadByte, loadByteIndexed, loadElem, movImm, movReg, patchJump, popReg, pushReg, store, storeElemIndexed, subReg, imulImm } from "../codegen/control-flow";
import { CMP_LT, CMP_LE, CMP_GT, CMP_GE, CMP_EQ, CMP_NE } from "../codegen/ops";
import { movPatch } from "../codegen/patch";
import { isNameVarRegister, utf8ByteLength } from "../name";
import { patchImm32, PATCH_ABS32_SIGNED } from "../codegen/patch";
import { readNameId } from "../name";
import { allocArrayValue, ARRAY_DEFAULT_CAPACITY } from "../codegen/tables";
import { BYTE_ARRAY_KIND, setApiResult } from "../codegen/builtin-values";

const MODE_755 = 0o755;
const O_RDONLY = 0x0;
const O_WRONLY = 0x1;
const O_RDWR   = 0x2;
const O_CREAT  = 0x40;
const O_TRUNC  = 0x200;
const O_APPEND = 0x400;

function parseFlags(s: string): number | undefined {
  switch (s || "r") {
    case "r": return O_RDONLY;
    case "r+": return O_RDWR;
    case "w": return O_WRONLY | O_CREAT | O_TRUNC;
    case "w+": return O_RDWR | O_CREAT | O_TRUNC;
    case "a": return O_WRONLY | O_CREAT | O_APPEND;
    case "a+": return O_RDWR | O_CREAT | O_APPEND;
    default: return undefined;
  }
}

// Keep the syscall result in rax; the compiler moves it to the destination
// variable register after the plugin emitter returns.
const REG_RAX = 0;
const REG_R8 = 8;
const REG_R9 = 9;
const REG_R10 = 10;
const REG_R11 = 11;
// Special permission bits (setuid, setgid, sticky) are deliberately excluded.
const MAX_MODE = 0o777;
const MAX_FD = 0x7fffffff;
const MAX_WRITEV = 1024;
const MAX_IOV_LENGTH = 0x7fffffff;

function pushU32(value: number, ctx: CompilerContext): void {
  ctx.instructs.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

function validMode(mode: number): boolean {
  return Number.isInteger(mode) && mode >= 0 && mode <= MAX_MODE;
}

function validFd(args: number, index: number, ctx: CompilerContext): boolean {
  const kind = readArgKind(args, index, ctx);
  if (kind === ARG_REGISTER) {
    const value = readArgValue(args, index, ctx);
    return value !== undefined && isNameVarRegister(value);
  }
  if (kind !== ARG_NUMBER) return false;
  const fd = readArgNumber(args, index, ctx)!;
  return Number.isSafeInteger(fd) && fd >= 0 && fd <= MAX_FD;
}

function resolveFd(argList: number, argIndex: number, ctx: CompilerContext): void {
  const kind = readArgKind(argList, argIndex, ctx);
  const val = readArgValue(argList, argIndex, ctx);
  if (kind === ARG_REGISTER && val !== undefined && isNameVarRegister(val)) {
    movReg(7, val, ctx);
  } else if (kind === ARG_NUMBER) {
    // immediate fd (e.g. 1 for stdout, 2 for stderr)
    // mov edi, imm32  — 5 bytes: 0xbf + 4-byte imm
    ctx.instructs.push(0xbf);
    pushU32(readArgNumber(argList, argIndex, ctx)!, ctx);
  }
}

// Check path existence with access(F_OK), without opening the target.
export function existsSync(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("existsSync accepts exactly one path");

  const kind = readArgKind(args, 0, ctx);
  const value = readArgValue(args, 0, ctx);
  const path = readArgString(args, 0, ctx);
  let pathOffset = -1;
  if (path !== undefined) {
    if (path.includes("\0")) throw new TypeError("existsSync path cannot contain a null byte");
    pathOffset = ctx.internPool.length;
    ctx.internPool.writeUtf8(path);
    ctx.internPool.push(0);
  } else if (value === undefined ||
      (kind !== ARG_CSTRING_REGISTER && kind !== ARG_REGISTER) ||
      !isNameVarRegister(value)) {
    throw new TypeError("existsSync path must be a compile-time string or runtime string pointer");
  }

  ctx.instructs.push(0xb8, SYS_ACCESS, 0, 0, 0);
  if (pathOffset >= 0) movPatch(7, pathOffset, ctx);
  else movReg(7, value!, ctx);
  movImm(6, 0, ctx); // F_OK: test existence without a permission check.
  ctx.instructs.push(0x0f, 0x05);

  // access returns zero on success and a negative errno on failure.
  cmp({ reg: REG_RAX }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movImm(REG_RAX, 1, ctx);
  const done = jmp(ctx);
  patchJump(missing, ctx.instructs.length, ctx);
  movImm(REG_RAX, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return REG_RAX;
}

export function openSync(args: number, ctx: CompilerContext): number | undefined {
  // path, flags='r', mode=0o666
  const path = readArgString(args, 0, ctx);
  const pathKind = readArgKind(args, 0, ctx);
  const pathReg = pathKind === ARG_CSTRING_REGISTER || pathKind === ARG_REGISTER
    ? readArgValue(args, 0, ctx) : undefined;
  if (path === undefined && (pathReg === undefined || !isNameVarRegister(pathReg)))
    throw new TypeError("openSync path must be a compile-time string or argv string variable");
  if (path !== undefined && path.includes("\0")) throw new TypeError("openSync path cannot contain a null byte");
  const count = readArgCount(args, ctx);
  if (count === undefined) throw new TypeError("openSync received an invalid argument list");
  if (count < 1 || count > 3) throw new TypeError("openSync accepts path, flags, and optional mode");
  const flagsText = count > 1 ? readArgString(args, 1, ctx) : "";
  if (flagsText === undefined) throw new TypeError("openSync flags must be a compile-time string");
  const flags = parseFlags(flagsText);
  if (flags === undefined) throw new TypeError(`unsupported openSync flags: ${flagsText}`);
  const modeKind = readArgKind(args, 2, ctx);
  const mode = count <= 2 ? 0o666 : modeKind === ARG_NUMBER ? readArgNumber(args, 2, ctx) : undefined;
  if (mode === undefined) throw new TypeError("openSync mode must be a numeric literal");
  if (!validMode(mode)) throw new RangeError(`openSync mode must be between 0 and 0777: ${mode}`);
  let index = -1;
  if (path !== undefined) { index = ctx.internPool.length; ctx.internPool.writeUtf8(path); ctx.internPool.push(0); }

  // mov rax, 2 (SYS_open)
  // mov rdi, path_addr
  // mov rsi, flags
  // mov rdx, mode
  // syscall
  // syscall result remains in rax for the compiler to bind to the variable.
  ctx.instructs.push(
    0xb8, SYS_OPEN, 0, 0, 0,
  );
  if (pathReg !== undefined) movReg(7, pathReg, ctx);
  else {
    ctx.instructs.push(0xbf); // mov rdi, path_addr (PATCH)
    patchImm32(ctx, index);
  }
  ctx.instructs.push(
    0xbe, flags & 0xff, (flags >> 8) & 0xff, 0, 0,
    0xba, mode & 0xff, (mode >> 8) & 0xff, 0, 0,
    0x0f, 0x05,
  );
  // Linux returns -errno in rax. Preserve that payload for catch(error).
  checkSyscallResult(ctx);

  return REG_RAX;
}

export function closeSync(args: number, ctx: CompilerContext): void {
  // args[0] = fd (number = register index or literal value)
  if (readArgCount(args, ctx) !== 1) throw new TypeError("closeSync accepts exactly one fd");
  if (!validFd(args, 0, ctx)) throw new TypeError("closeSync fd must be a numeric literal or supported fd variable");
  ctx.instructs.push(0xb8, SYS_CLOSE, 0, 0, 0); // mov rax, SYS_close
  resolveFd(args, 0, ctx);
  ctx.instructs.push(0x0f, 0x05);                // syscall
  checkSyscallResult(ctx);
}

// Read up to the capacity of a Uint8Array allocated by the compiler. The
// syscall result (bytes read, zero at EOF, or -errno) remains in rax so a
// variable declaration can capture it in the usual way.
// Synchronous UTF-8 file read for self-host module loading. The file size is
// obtained with lseek so the anonymous mapping is sized per file rather than
// reserving a large fixed buffer for every module in the graph.
const MAX_READ_FILE_SIZE = Math.min(64 * 1024 * 1024, MAX_MMAP_SIZE - 1);
const REG_RDI = 7;
const REG_RSI = 6;
const REG_RDX = 2;
const REG_R12 = 12; // saved file descriptor
const REG_R13 = 13; // file length
const REG_R14 = 14; // mapped output buffer
const REG_R15 = 15; // bytes read

function raiseWhenComparisonFails(
  op: number, left: number, right: number, ctx: CompilerContext,
  cleanup?: () => void,
): void {
  cmp({ reg: left }, { imm: right }, ctx);
  const accepted = jccFalse(cmpJccFalse(op) ^ 1, ctx); // continue only when the comparison succeeds
  // Some emitters keep callee-saved scratch registers on the stack while
  // building a result. Restore them on the exceptional edge before unwinding.
  if (cleanup) cleanup();
  emitRuntimeException(ctx);
  patchJump(accepted, ctx.instructs.length, ctx);
}

function restoreReadFileScratchRegisters(ctx: CompilerContext): void {
  popReg(REG_R15, ctx);
  popReg(REG_R14, ctx);
  popReg(REG_R13, ctx);
  popReg(REG_R12, ctx);
}

// Release resources acquired by readFileSync before handing an errno to the
// language unwinder. Preserve RAX so catch(error) still receives the syscall
// failure rather than the cleanup syscall's result.
function cleanupReadFileResources(
  ctx: CompilerContext, unmapBuffer: boolean, closeDescriptor: boolean,
): void {
  pushReg(REG_RAX, ctx);
  if (unmapBuffer) {
    ctx.instructs.push(0xb8, SYS_MUNMAP, 0, 0, 0);
    movReg(REG_RDI, REG_R14, ctx);
    movReg(REG_RSI, REG_R13, ctx);
    addImm(REG_RSI, 1, ctx);
    ctx.instructs.push(0x0f, 0x05);
  }
  if (closeDescriptor) {
    ctx.instructs.push(0xb8, SYS_CLOSE, 0, 0, 0);
    movReg(REG_RDI, REG_R12, ctx);
    ctx.instructs.push(0x0f, 0x05);
  }
  popReg(REG_RAX, ctx);
  restoreReadFileScratchRegisters(ctx);
}

export function readFileSync(args: number, ctx: CompilerContext): number {
  const count = readArgCount(args, ctx);
  if (count === undefined || count < 1 || count > 2)
    throw new TypeError("readFileSync accepts a path and optional UTF-8 encoding");

  const pathKind = readArgKind(args, 0, ctx);
  const pathValue = readArgValue(args, 0, ctx);
  const path = readArgString(args, 0, ctx);
  if (pathKind === ARG_STRING) {
    if (path === undefined || path.includes("\0"))
      throw new TypeError("readFileSync path must be a valid string without null bytes");
  } else if ((pathKind !== ARG_CSTRING_REGISTER && pathKind !== ARG_REGISTER) ||
      pathValue === undefined || !isNameVarRegister(pathValue)) {
    throw new TypeError("readFileSync path must be a compile-time string or runtime string pointer");
  }

  if (count === 2) {
    const encoding = readArgString(args, 1, ctx);
    if (encoding !== "utf8" && encoding !== "utf-8")
      throw new TypeError("readFileSync currently supports only UTF-8 encoding");
  }

  let pathOffset = -1;
  if (path !== undefined) {
    pathOffset = ctx.internPool.length;
    ctx.internPool.writeUtf8(path);
    ctx.internPool.push(0);
  }

  // Preserve every callee-saved scratch register used by the emitter. The
  // source-call wrapper may itself be preserving argument registers.
  pushReg(REG_R12, ctx);
  pushReg(REG_R13, ctx);
  pushReg(REG_R14, ctx);
  pushReg(REG_R15, ctx);

  // open(path, O_RDONLY)
  ctx.instructs.push(0xb8, SYS_OPEN, 0, 0, 0);
  if (pathOffset >= 0) movPatch(REG_RDI, pathOffset, ctx);
  else movReg(REG_RDI, pathValue!, ctx);
  movImm(REG_RSI, 0, ctx);
  movImm(REG_RDX, 0, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => restoreReadFileScratchRegisters(ctx));
  movReg(REG_R12, REG_RAX, ctx);

  // lseek(fd, 0, SEEK_END) gives the exact regular-file size.
  ctx.instructs.push(0xb8, SYS_LSEEK, 0, 0, 0);
  movReg(REG_RDI, REG_R12, ctx);
  movImm(REG_RSI, 0, ctx);
  movImm(REG_RDX, 2, ctx); // SEEK_END
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReadFileResources(ctx, false, true));
  raiseWhenComparisonFails(CMP_LT, REG_RAX, MAX_READ_FILE_SIZE + 1, ctx,
    () => cleanupReadFileResources(ctx, false, true));
  movReg(REG_R13, REG_RAX, ctx);

  // Rewind before reading the file contents.
  ctx.instructs.push(0xb8, SYS_LSEEK, 0, 0, 0);
  movReg(REG_RDI, REG_R12, ctx);
  movImm(REG_RSI, 0, ctx);
  movImm(REG_RDX, 0, ctx); // SEEK_SET
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReadFileResources(ctx, false, true));

  // mmap(fileLength + 1) leaves room for a trailing NUL, including empty files.
  ctx.instructs.push(0xb8, SYS_MMAP, 0, 0, 0);
  movImm(REG_RDI, 0, ctx);
  movReg(REG_RSI, REG_R13, ctx);
  addImm(REG_RSI, 1, ctx);
  movImm(REG_RDX, PROT_READ | PROT_WRITE, ctx);
  movImm(10, MAP_PRIVATE | MAP_ANONYMOUS, ctx);
  movImm(8, -1, ctx);
  movImm(9, 0, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReadFileResources(ctx, false, true));
  movReg(REG_R14, REG_RAX, ctx);

  // Loop until the lseek-reported byte count has been read. A short read is
  // retried; EOF ends the loop and the zero-filled mapping supplies the NUL.
  movImm(REG_R15, 0, ctx);
  const readLoop = ctx.instructs.length;
  cmp({ reg: REG_R15 }, { reg: REG_R13 }, ctx);
  const readDone = jccFalse(cmpJccFalse(CMP_LT), ctx);
  ctx.instructs.push(0xb8, SYS_READ, 0, 0, 0);
  movReg(REG_RDI, REG_R12, ctx);
  movReg(REG_RSI, REG_R14, ctx);
  addReg(REG_RSI, REG_R15, ctx);
  movReg(REG_RDX, REG_R13, ctx);
  subReg(REG_RDX, REG_R15, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReadFileResources(ctx, true, true));
  cmp({ reg: REG_RAX }, { imm: 0 }, ctx);
  const eof = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addReg(REG_R15, REG_RAX, ctx);
  const repeat = jmp(ctx);
  patchJump(repeat, readLoop, ctx);
  const done = ctx.instructs.length;
  patchJump(readDone, done, ctx);
  patchJump(eof, done, ctx);

  // Explicitly write the terminator at the actual number of bytes read.
  movImm(REG_RAX, 0, ctx);
  storeElemIndexed(REG_R14, REG_R15, REG_RAX, 1, ctx);

  // close(fd), return the mapped UTF-8 C string in rax.
  ctx.instructs.push(0xb8, SYS_CLOSE, 0, 0, 0);
  movReg(REG_RDI, REG_R12, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReadFileResources(ctx, true, false));
  movReg(REG_RAX, REG_R14, ctx);

  popReg(REG_R15, ctx);
  popReg(REG_R14, ctx);
  popReg(REG_R13, ctx);
  popReg(REG_R12, ctx);
  return REG_RAX;
}

export function readSync(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 2)
    throw new TypeError("readSync accepts exactly an fd and a Uint8Array buffer");
  if (!validFd(args, 0, ctx))
    throw new TypeError("readSync fd must be a numeric literal or supported fd variable");
  if (readArgKind(args, 1, ctx) !== ARG_BYTE_BUFFER)
    throw new TypeError("readSync buffer must be a Uint8Array with a known capacity");

  const bufferId = readArgValue(args, 1, ctx)!;
  const length = ctx.bufferLengths[bufferId];
  const bufferReg = readNameId(bufferId, ctx);
  if (ctx.bufferSizes[bufferId] !== 1 || !Number.isSafeInteger(length) || length <= 0 ||
      length > 0x7ffff000 || bufferReg === undefined)
    throw new TypeError("readSync buffer must be a non-empty Uint8Array with known capacity");

  ctx.instructs.push(0xb8, SYS_READ, 0, 0, 0); // mov eax, SYS_read
  resolveFd(args, 0, ctx);
  movReg(6, bufferReg, ctx); // mov rsi, buffer pointer
  ctx.instructs.push(
    0xba, length & 0xff, (length >>> 8) & 0xff, (length >>> 16) & 0xff, (length >>> 24) & 0xff,
    0x0f, 0x05,
  );
  checkSyscallResult(ctx);
  return REG_RAX;
}


const READDIR_BUFFER_BYTES = 64 * 1024;
const READDIR_NAME_BYTES = 256;
const READDIR_STORAGE_BYTES =
  READDIR_BUFFER_BYTES + ARRAY_DEFAULT_CAPACITY * READDIR_NAME_BYTES;
const O_DIRECTORY = 0x10000;

// The kernel's dirent64 records live in the first 64 KiB. Copy each name into
// a stable slot after that buffer before asking getdents64 for the next batch.
function cleanupReaddirBuffer(ctx: CompilerContext, closeDescriptor: boolean): void {
  pushReg(REG_RAX, ctx);
  if (closeDescriptor) {
    ctx.instructs.push(0xb8, SYS_CLOSE, 0, 0, 0);
    movReg(REG_RDI, REG_R12, ctx);
    ctx.instructs.push(0x0f, 0x05);
  }
  ctx.instructs.push(0xb8, SYS_MUNMAP, 0, 0, 0);
  movReg(REG_RDI, REG_R15, ctx);
  movImm(REG_RSI, READDIR_STORAGE_BYTES, ctx);
  ctx.instructs.push(0x0f, 0x05);
  popReg(REG_RAX, ctx);
  restoreReadFileScratchRegisters(ctx);
}

/** Synchronously read a directory into a runtime string array. */
export function readdirSync(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("readdirSync accepts exactly one path");

  const kind = readArgKind(args, 0, ctx);
  const value = readArgValue(args, 0, ctx);
  const path = readArgString(args, 0, ctx);
  let pathOffset = -1;
  let pathScratchOffset = -1;

  if (kind === ARG_STRING) {
    if (path === undefined || path.includes("\\0"))
      throw new TypeError("readdirSync path must be a valid string without null bytes");
    pathOffset = ctx.internPool.length;
    ctx.internPool.writeUtf8(path);
    ctx.internPool.push(0);
  } else if ((kind === ARG_CSTRING_REGISTER || kind === ARG_REGISTER) &&
      value !== undefined && isNameVarRegister(value)) {
    // Save a runtime path before mmap/array registration can clobber its register.
    pathScratchOffset = ctx.internPool.length;
    ctx.internPool.push(new Uint8Array(8));
    const scratch = [REG_R10, REG_R11, REG_R9, REG_R8, REG_RAX, 1, 2, 6, 7]
      .find(register => register !== value);
    if (scratch === undefined)
      throw new TypeError("readdirSync cannot preserve the runtime path pointer");
    movPatch(scratch, pathScratchOffset, ctx);
    store(scratch, 0, value, ctx);
  } else {
    throw new TypeError("readdirSync path must be a compile-time string or runtime string pointer");
  }

  // Allocate a growable string[] and remember its pointer while allocating the
  // directory/name arena. The returned elements point into the stable name area.
  allocArrayValue(REG_R8, 0, ctx, true);
  const arrayOffset = ctx.internPool.length;
  ctx.internPool.push(new Uint8Array(8));
  movPatch(REG_R11, arrayOffset, ctx);
  store(REG_R11, 0, REG_R8, ctx);
  mmap(READDIR_STORAGE_BYTES, REG_R8, ctx);

  // Hold the result array, directory fd, and storage mapping across syscalls.
  pushReg(REG_R12, ctx);
  pushReg(REG_R13, ctx);
  pushReg(REG_R14, ctx);
  pushReg(REG_R15, ctx);
  movReg(REG_R15, REG_R8, ctx);
  movPatch(REG_R14, arrayOffset, ctx);
  load(REG_R14, REG_R14, 0, ctx);

  if (pathOffset >= 0) movPatch(REG_RDI, pathOffset, ctx);
  else {
    movPatch(REG_R10, pathScratchOffset, ctx);
    load(REG_RDI, REG_R10, 0, ctx);
  }

  // open(path, O_RDONLY | O_DIRECTORY)
  ctx.instructs.push(0xb8, SYS_OPEN, 0, 0, 0);
  movImm(REG_RSI, O_DIRECTORY, ctx);
  movImm(REG_RDX, 0, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReaddirBuffer(ctx, false));
  movReg(REG_R12, REG_RAX, ctx);

  const readNextBatch = ctx.instructs.length;
  ctx.instructs.push(0xb8, SYS_GETDENTS64, 0, 0, 0);
  movReg(REG_RDI, REG_R12, ctx);
  movReg(REG_RSI, REG_R15, ctx);
  movImm(REG_RDX, READDIR_BUFFER_BYTES, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReaddirBuffer(ctx, true));

  cmp({ reg: REG_RAX }, { imm: 0 }, ctx);
  const endOfDirectory = jccFalse(cmpJccFalse(CMP_GT), ctx);
  movReg(REG_R8, REG_RAX, ctx);
  addReg(REG_R8, REG_R15, ctx);
  movReg(REG_R13, REG_R15, ctx);

  const entryLoop = ctx.instructs.length;
  cmp({ reg: REG_R13 }, { reg: REG_R8 }, ctx);
  const batchDone = jccFalse(cmpJccFalse(CMP_LT), ctx);

  // Linux dirent64: d_reclen is at byte 16; d_name starts at byte 19.
  loadElem(REG_R9, REG_R13, 16, 2, false, ctx);
  movReg(REG_RAX, REG_R13, ctx);
  addImm(REG_RAX, 19, ctx);

  // readdir omits "." and "..", but retains other dot-prefixed names.
  loadByte(REG_R11, REG_RAX, 0, ctx);
  cmp({ reg: REG_R11 }, { imm: 0x2e }, ctx);
  const notDot = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  loadByte(REG_R11, REG_RAX, 1, ctx);
  cmp({ reg: REG_R11 }, { imm: 0 }, ctx);
  const singleDot = jccFalse(cmpJccFalse(CMP_NE), ctx);
  cmp({ reg: REG_R11 }, { imm: 0x2e }, ctx);
  const secondNotDot = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  loadByte(REG_R11, REG_RAX, 2, ctx);
  cmp({ reg: REG_R11 }, { imm: 0 }, ctx);
  const thirdNotZero = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  const skipDots = jmp(ctx);

  const appendEntry = ctx.instructs.length;
  patchJump(notDot, appendEntry, ctx);
  patchJump(secondNotDot, appendEntry, ctx);
  patchJump(thirdNotZero, appendEntry, ctx);

  loadElem(REG_R11, REG_R14, -16, 8, false, ctx);
  cmp({ reg: REG_R11 }, { imm: ARRAY_DEFAULT_CAPACITY }, ctx);
  const full = jccFalse(cmpJccFalse(CMP_LT), ctx);

  // Each array slot contains a pointer to a separate 256-byte C-string slot.
  movReg(REG_R10, REG_R11, ctx);
  imulImm(REG_R10, READDIR_NAME_BYTES, ctx);
  addImm(REG_R10, READDIR_BUFFER_BYTES, ctx);
  addReg(REG_R10, REG_R15, ctx);
  storeElemIndexed(REG_R14, REG_R11, REG_R10, 8, ctx);

  // Copy the kernel name before the next getdents64 call reuses the buffer.
  movImm(REG_RDX, 0, ctx);
  const copyName = ctx.instructs.length;
  loadByteIndexed(REG_R11, REG_RAX, REG_RDX, ctx);
  storeElemIndexed(REG_R10, REG_RDX, REG_R11, 1, ctx);
  cmp({ reg: REG_R11 }, { imm: 0 }, ctx);
  const nameCopied = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(REG_RDX, 1, ctx);
  const nextNameByte = jmp(ctx);
  patchJump(nextNameByte, copyName, ctx);
  const afterName = ctx.instructs.length;
  patchJump(nameCopied, afterName, ctx);

  loadElem(REG_R11, REG_R14, -16, 8, false, ctx);
  addImm(REG_R11, 1, ctx);
  store(REG_R14, -16, REG_R11, ctx);
  const appended = jmp(ctx);

  const skipEntry = ctx.instructs.length;
  patchJump(singleDot, skipEntry, ctx);
  patchJump(skipDots, skipEntry, ctx);
  const skipped = jmp(ctx);

  const overflow = ctx.instructs.length;
  patchJump(full, overflow, ctx);
  cleanupReaddirBuffer(ctx, true);
  exitProcess(ctx, 1);

  const advanceEntry = ctx.instructs.length;
  patchJump(appended, advanceEntry, ctx);
  patchJump(skipped, advanceEntry, ctx);
  addReg(REG_R13, REG_R9, ctx);
  patchJump(jmp(ctx), entryLoop, ctx);
  patchJump(batchDone, readNextBatch, ctx);

  const closeDirectory = ctx.instructs.length;
  patchJump(endOfDirectory, closeDirectory, ctx);
  ctx.instructs.push(0xb8, SYS_CLOSE, 0, 0, 0);
  movReg(REG_RDI, REG_R12, ctx);
  ctx.instructs.push(0x0f, 0x05);
  checkSyscallResult(ctx, () => cleanupReaddirBuffer(ctx, false));

  movReg(REG_RAX, REG_R14, ctx);
  restoreReadFileScratchRegisters(ctx);
  setApiResult(ctx, BYTE_ARRAY_KIND, 8, true, 0);
  return REG_RAX;
}

export function chmodSync(args: number, ctx: CompilerContext): void {
  const path = readArgString(args, 0, ctx);
  const pathKind = readArgKind(args, 0, ctx);
  const pathReg = pathKind === ARG_CSTRING_REGISTER || pathKind === ARG_REGISTER
    ? readArgValue(args, 0, ctx)
    : undefined;
  if (path === undefined && (pathReg === undefined || !isNameVarRegister(pathReg)))
    throw new TypeError("chmodSync path must be a compile-time string or runtime string pointer");
  if (path !== undefined && path.includes("\0")) throw new TypeError("chmodSync path cannot contain a null byte");
  const count = readArgCount(args, ctx);
  if (count === undefined) throw new TypeError("chmodSync received an invalid argument list");
  if (count < 1 || count > 2) throw new TypeError("chmodSync accepts path and optional mode");
  const modeKind = readArgKind(args, 1, ctx);
  const mode = count <= 1 ? MODE_755 : modeKind === ARG_NUMBER ? readArgNumber(args, 1, ctx) : undefined;
  if (mode === undefined) throw new TypeError("chmodSync mode must be a numeric literal");
  if (!validMode(mode)) throw new RangeError(`chmodSync mode must be between 0 and 0777: ${mode}`);
  let i = -1;
  if (path !== undefined) { i = ctx.internPool.length; ctx.internPool.writeUtf8(path); ctx.internPool.push(0); }

  // mov rax, 90 (SYS_chmod)
  // mov rdi, path_addr
  // mov rsi, mode
  // syscall
  ctx.instructs.push(0xb8, SYS_CHMOD, 0, 0, 0);
  if (pathReg !== undefined) movReg(7, pathReg, ctx);
  else {
    ctx.instructs.push(0xbf); // mov rdi, path_addr (PATCH)
    patchImm32(ctx, i);
  }
  ctx.instructs.push(
    0xbe, mode & 0xff, (mode >> 8) & 0xff, 0, 0,
    0x0f, 0x05,
  );
  checkSyscallResult(ctx);
}

export function writeSync(args: number, ctx: CompilerContext): void {
  const count = readArgCount(args, ctx);
  if (count !== 2 && count !== 3 && count !== 4)
    throw new TypeError("writeSync accepts fd, byte data, and optional offset/length");
  if (!validFd(args, 0, ctx)) throw new TypeError("writeSync fd must be a numeric literal or supported fd variable");

  const bufferKind = readArgKind(args, 1, ctx);
  if (bufferKind === ARG_BYTE_BUFFER || bufferKind === ARG_REGISTER) {
    const bufferId = bufferKind === ARG_BYTE_BUFFER ? readArgValue(args, 1, ctx)! : undefined;
    const bufferReg = bufferId === undefined ? readArgValue(args, 1, ctx) : readNameId(bufferId, ctx);
    if (bufferReg === undefined || !isNameVarRegister(bufferReg))
      throw new TypeError("writeSync byte data must be a supported byte buffer or pointer register");

    let length = bufferId === undefined ? undefined : ctx.bufferLengths[bufferId];
    let lengthReg: number | undefined;
    let offset = 0;
    let offsetReg: number | undefined;
    const lengthIndex = count === 4 ? 3 : 2;
    if (count === 4) {
      const offsetKind = readArgKind(args, 2, ctx);
      if (offsetKind === ARG_NUMBER) offset = readArgNumber(args, 2, ctx)!;
      else if (offsetKind === ARG_REGISTER) {
        offsetReg = readArgValue(args, 2, ctx);
        if (offsetReg === undefined || !isNameVarRegister(offsetReg))
          throw new TypeError("writeSync offset must be a non-negative integer or supported integer register");
      } else throw new TypeError("writeSync offset must be a non-negative integer or supported integer register");
      if (offset < 0 || !Number.isSafeInteger(offset))
        throw new RangeError("writeSync offset must be a non-negative safe integer");
    }
    if (count >= 3) {
      const lengthKind = readArgKind(args, lengthIndex, ctx);
      if (lengthKind === ARG_NUMBER) length = readArgNumber(args, lengthIndex, ctx);
      else if (lengthKind === ARG_REGISTER) {
        lengthReg = readArgValue(args, lengthIndex, ctx);
        length = undefined;
        if (lengthReg === undefined || !isNameVarRegister(lengthReg))
          throw new TypeError("writeSync length must be a numeric literal or supported integer register");
      } else throw new TypeError("writeSync length must be a numeric literal or supported integer register");
    }
    if (length !== undefined && (!Number.isSafeInteger(length) || length < 0 || length > 0x7ffff000))
      throw new RangeError("writeSync byte length is outside the Linux syscall limit");
    if (bufferId !== undefined && length !== undefined &&
        (offset > ctx.bufferLengths[bufferId] || length > ctx.bufferLengths[bufferId] - offset))
      throw new RangeError("writeSync range exceeds byte buffer capacity");
    if (length === 0) return;

    ctx.instructs.push(0xb8, SYS_WRITE, 0, 0, 0);
    resolveFd(args, 0, ctx);
    movReg(6, bufferReg, ctx);
    if (offsetReg !== undefined) addReg(6, offsetReg, ctx);
    else if (offset !== 0) addImm(6, offset, ctx);
    if (lengthReg !== undefined) movReg(2, lengthReg, ctx);
    else {
      if (length === undefined) throw new TypeError("writeSync byte buffer length is unknown");
      movImm(2, length, ctx);
    }
    ctx.instructs.push(0x0f, 0x05);
    checkSyscallResult(ctx);
    return;
  }

  if (count !== 2) throw new TypeError("writeSync length is only valid for byte data");
  const data = readArgString(args, 1, ctx);
  if (data === undefined) throw new TypeError("writeSync data must be a compile-time string or supported byte buffer");
  const len = utf8ByteLength(data);
  if (len > 0x7ffff000) throw new RangeError("writeSync data exceeds the Linux syscall length limit");
  if (len === 0) return;
  const i = ctx.internPool.length; ctx.internPool.writeUtf8(data);

  ctx.instructs.push(0xb8, SYS_WRITE, 0, 0, 0);
  resolveFd(args, 0, ctx);
  ctx.instructs.push(0xbe);
  patchImm32(ctx, i);
  ctx.instructs.push(0xba, len & 0xff, (len >>> 8) & 0xff, (len >>> 16) & 0xff, (len >>> 24) & 0xff, 0x0f, 0x05);
  checkSyscallResult(ctx);
}
export function writevSync(args: number, ctx: CompilerContext): void {
  if (readArgCount(args, ctx) !== 2) throw new TypeError("writevSync accepts exactly fd and a literal string array");
  const listId = readArgKind(args, 1, ctx) === ARG_LIST ? readArgValue(args, 1, ctx) : -1;
  if (listId === undefined || !Number.isSafeInteger(listId) || listId < 0)
    throw new TypeError("writevSync data must be a literal array");
  if (!validFd(args, 0, ctx)) throw new TypeError("writevSync fd must be a numeric literal or supported fd variable");
  const N = readArgCount(listId, ctx);
  if (N === undefined) throw new TypeError("writevSync received an invalid array argument list");
  if (N === 0) return;
  if (N > MAX_WRITEV) throw new RangeError(`writevSync supports at most ${MAX_WRITEV} chunks`);

  // Validate before emitting so an unsupported item leaves no partial code.
  for (let i = 0; i < N; i++) {
    const chunk = readArgString(listId, i, ctx);
    if (chunk === undefined) throw new TypeError(`writevSync chunk ${i} must be a compile-time string`);
    if (utf8ByteLength(chunk) > MAX_IOV_LENGTH) throw new RangeError(`writevSync chunk ${i} exceeds the iovec length limit`);
  }

  // 64-byte aligned stack allocation; imm32 and disp32 prevent byte truncation.
  const allocBytes = Math.ceil((N * 16) / 64) * 64;
  ctx.instructs.push(0x48, 0x81, 0xec); // sub rsp, imm32
  pushU32(allocBytes, ctx);

  // Fill iovec structs on stack: [base_ptr (8 bytes), len (8 bytes)]
  for (let i = 0; i < N; i++) {
    const disp = i * 16;
    const chunk = readArgString(listId, i, ctx)!;
    const chunkIndex = ctx.internPool.length; ctx.internPool.writeUtf8(chunk);
    const len = ctx.internPool.length - chunkIndex;

    // mov qword ptr [rsp + disp32], imm32 (patched to chunk address)
    ctx.instructs.push(0x48, 0xc7, 0x84, 0x24);
    pushU32(disp, ctx);
    if (len > 0) patchImm32(ctx, chunkIndex, PATCH_ABS32_SIGNED);
    else ctx.instructs.push(0, 0, 0, 0);

    // mov qword ptr [rsp + disp32 + 8], len
    ctx.instructs.push(0x48, 0xc7, 0x84, 0x24);
    pushU32(disp + 8, ctx);
    pushU32(len, ctx);
  }

  // mov rax, 20 (SYS_WRITEV)
  ctx.instructs.push(0xb8, SYS_WRITEV, 0, 0, 0);

  // mov rdi, <fd>
  resolveFd(args, 0, ctx);

  ctx.instructs.push(
    0x48, 0x89, 0xe6,                       // mov rsi, rsp (pointer to iovec array on stack)
    0xba, N & 0xff, (N >>> 8) & 0xff, (N >>> 16) & 0xff, (N >>> 24) & 0xff, // mov edx, N
    0x0f, 0x05,                             // syscall
    0x48, 0x81, 0xc4,                       // add rsp, imm32 (restore stack pointer)
  );
  pushU32(allocBytes, ctx);
  checkSyscallResult(ctx);
}

