import type { CompilerContext } from "./context";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, load, loadElemIndexed,
  movImm, movReg, patchJump, popReg, pushReg, store, storeElemImm, storeElemIndexed,
} from "./control-flow";
import { CMP_EQ, CMP_LT, CMP_NE } from "./ops";
import { movPatch } from "./patch";
import { mmap } from "./syscall";

const RAX = 0;
const RDX = 2;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;

// Chunk control header: next pointer + live count. Instance metadata lives in
// four independent parallel lanes, never in an array-of-structures record.
const CHUNK_ENTRIES = 64;
const CHUNK_HEADER_BYTES = 16;
const POINTERS_OFFSET = CHUNK_HEADER_BYTES;
const KINDS_OFFSET = POINTERS_OFFSET + CHUNK_ENTRIES * 8;
const LENGTHS_OFFSET = KINDS_OFFSET + CHUNK_ENTRIES * 8;
const CAPACITIES_OFFSET = LENGTHS_OFFSET + CHUNK_ENTRIES * 8;
const CHUNK_BYTES = CAPACITIES_OFFSET + CHUNK_ENTRIES * 8;
const RUNTIME_ARRAY_KIND = 1;

function registryHeadOffset(ctx: CompilerContext): number {
  if (!Number.isSafeInteger(ctx.runtimeArrayRegistryHeadOffset) ||
      ctx.runtimeArrayRegistryHeadOffset < 0) {
    const offset = ctx.internPool.length;
    ctx.internPool.push(new Uint8Array(8));
    ctx.runtimeArrayRegistryHeadOffset = offset;
  }
  return ctx.runtimeArrayRegistryHeadOffset;
}

/** Append one runtime allocation to the registry's SoA columns. */
export function registerRuntimeArray(
  pointerRegister: number, length: number, capacity: number, ctx: CompilerContext,
): void {
  if (!Number.isInteger(pointerRegister) || pointerRegister < 0 || pointerRegister > 15)
    throw new RangeError(`runtime array pointer register is invalid: ${pointerRegister}`);
  if (!Number.isSafeInteger(length) || length < 0 ||
      !Number.isSafeInteger(capacity) || capacity < length)
    throw new RangeError("runtime array length/capacity metadata is invalid");

  const headOffset = registryHeadOffset(ctx);
  pushReg(pointerRegister, ctx);
  movPatch(R8, headOffset, ctx);
  load(R8, R8, 0, ctx);
  cmp({ reg: R8 }, { imm: 0 }, ctx);
  const noChunk = jccFalse(cmpJccFalse(CMP_NE), ctx);
  load(R9, R8, 8, ctx);
  cmp({ reg: R9 }, { imm: CHUNK_ENTRIES }, ctx);
  const fullChunk = jccFalse(cmpJccFalse(CMP_LT), ctx);
  const keepExistingChunk = jmp(ctx);

  const createChunk = ctx.instructs.length;
  patchJump(noChunk, createChunk, ctx);
  patchJump(fullChunk, createChunk, ctx);
  pushReg(R8, ctx);
  mmap(CHUNK_BYTES, R8, ctx);
  popReg(R9, ctx);
  store(R8, 0, R9, ctx);
  storeElemImm(R8, 8, 0, 8, ctx);
  movPatch(R9, headOffset, ctx);
  store(R9, 0, R8, ctx);
  movImm(R9, 0, ctx);

  const append = ctx.instructs.length;
  patchJump(keepExistingChunk, append, ctx);
  popReg(R10, ctx);
  movReg(R11, R8, ctx);
  addImm(R11, POINTERS_OFFSET, ctx);
  storeElemIndexed(R11, R9, R10, 8, ctx);

  movReg(R11, R8, ctx);
  addImm(R11, KINDS_OFFSET, ctx);
  movImm(RAX, RUNTIME_ARRAY_KIND, ctx);
  storeElemIndexed(R11, R9, RAX, 8, ctx);

  movReg(R11, R8, ctx);
  addImm(R11, LENGTHS_OFFSET, ctx);
  movImm(RAX, length, ctx);
  storeElemIndexed(R11, R9, RAX, 8, ctx);

  movReg(R11, R8, ctx);
  addImm(R11, CAPACITIES_OFFSET, ctx);
  movImm(RAX, capacity, ctx);
  storeElemIndexed(R11, R9, RAX, 8, ctx);

  addImm(R9, 1, ctx);
  store(R8, 8, R9, ctx);
  movReg(pointerRegister, R10, ctx);
}

/** Runtime identity check; arbitrary values are compared, never dereferenced. */
export function emitRuntimeArrayIdentityCheck(pointerRegister: number, ctx: CompilerContext): void {
  if (!Number.isInteger(pointerRegister) || pointerRegister < 0 || pointerRegister > 15)
    throw new RangeError(`runtime array lookup register is invalid: ${pointerRegister}`);
  const headOffset = registryHeadOffset(ctx);

  movImm(RAX, 0, ctx);
  movPatch(R8, headOffset, ctx);
  load(R8, R8, 0, ctx);

  const chunkLoop = ctx.instructs.length;
  cmp({ reg: R8 }, { imm: 0 }, ctx);
  const noChunk = jccFalse(cmpJccFalse(CMP_NE), ctx);
  load(R9, R8, 8, ctx);
  movImm(R11, 0, ctx);

  const entryLoop = ctx.instructs.length;
  cmp({ reg: R11 }, { reg: R9 }, ctx);
  const chunkExhausted = jccFalse(cmpJccFalse(CMP_LT), ctx);

  movReg(R10, R8, ctx);
  addImm(R10, POINTERS_OFFSET, ctx);
  loadElemIndexed(R10, R10, R11, 8, false, ctx);
  cmp({ reg: R10 }, { reg: pointerRegister }, ctx);
  const pointerMismatch = jccFalse(cmpJccFalse(CMP_EQ), ctx);

  movReg(RDX, R8, ctx);
  addImm(RDX, KINDS_OFFSET, ctx);
  loadElemIndexed(RDX, RDX, R11, 8, false, ctx);
  cmp({ reg: RDX }, { imm: RUNTIME_ARRAY_KIND }, ctx);
  const kindMismatch = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movImm(RAX, 1, ctx);
  const found = jmp(ctx);

  const nextEntry = ctx.instructs.length;
  patchJump(pointerMismatch, nextEntry, ctx);
  addImm(R11, 1, ctx);
  const repeatEntry = jmp(ctx);
  patchJump(repeatEntry, entryLoop, ctx);

  const nextChunk = ctx.instructs.length;
  patchJump(chunkExhausted, nextChunk, ctx);
  load(R8, R8, 0, ctx);
  const repeatChunk = jmp(ctx);
  patchJump(repeatChunk, chunkLoop, ctx);

  const done = ctx.instructs.length;
  patchJump(noChunk, done, ctx);
  patchJump(kindMismatch, done, ctx);
  patchJump(found, done, ctx);
}
