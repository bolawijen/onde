import type { CompilerContext } from "./context";
import type { CmpOp } from "./ops";
import { CMP_LT, CMP_LE, CMP_GT, CMP_GE, CMP_EQ, CMP_NE } from "./ops";

// ─── Operands ────────────────────────────────────────────────────────────
// A resolved operand is either a 64-bit register slot (r12+) or an immediate.
export type Operand = { reg: number } | { imm: number };

// Near conditional jump (0f 8x) taken when the comparison is *false*.
// Keyed on the internal CmpOp, so this file stays parser-agnostic.
export function cmpJccFalse(op: CmpOp): number {
  if (op === CMP_LT) return 0x8d; // jge
  if (op === CMP_LE) return 0x8f; // jg
  if (op === CMP_GT) return 0x8e; // jle
  if (op === CMP_GE) return 0x8c; // jl
  if (op === CMP_EQ) return 0x85; // jne
  if (op === CMP_NE) return 0x84; // je
  throw new RangeError("unknown comparison operation: " + op);
}

// ─── cmp ─────────────────────────────────────────────────────────────────
//  `cmp <left>, <right>`, setting flags for `left - right`.
// `left` must be a register; `right` is a register or an immediate.
export function cmp(left: Operand, right: Operand, ctx: CompilerContext): void {
  const ins = ctx.instructs;

  if ("reg" in left && "reg" in right) {
    // cmp r/m64, r64 -> REX.W 39 /r
    ins.push(rex(true, right.reg >= 8, left.reg >= 8), 0x39, modrmRR(left.reg, right.reg));
    return;
  }

  if ("reg" in left && "imm" in right) {
    // cmp r/m64, imm32 -> REX.W 81 /7 id
    immOp(7, left.reg, right.imm, ctx);
  }
}

// ─── jumps ───────────────────────────────────────────────────────────────
// Jump displacements are rel32, relative to the end of the jump instruction.
// They are patched once the target position is known.

//  a near `jcc` (0f 8x) taken when the preceding comparison is false.
// Returns the offset of the rel32 operand for later patching.
export function jccFalse(opcode: number, ctx: CompilerContext): number {
  ctx.instructs.push(0x0f, opcode, 0, 0, 0, 0);
  return ctx.instructs.length - 4;
}

//  an unconditional near `jmp` (e9). Returns the rel32 operand offset.
export function jmp(ctx: CompilerContext): number {
  ctx.instructs.push(0xe9, 0, 0, 0, 0);
  return ctx.instructs.length - 4;
}

//  a near `call rel32` (e8). Returns the rel32 operand offset, patched the
// same way as a jump (relative to the end of the instruction).
export function call(ctx: CompilerContext): number {
  ctx.instructs.push(0xe8, 0, 0, 0, 0);
  return ctx.instructs.length - 4;
}

// ret -> c3
export function ret(ctx: CompilerContext): void {
  ctx.instructs.push(0xc3);
}

// push/pop r64 -> 50+rd / 58+rd (REX.B for r8+). Used to preserve the
// variable registers across a call.
export function pushReg(reg: number, ctx: CompilerContext): void {
  if (reg >= 8) ctx.instructs.push(0x41);
  ctx.instructs.push(0x50 + (reg & 7));
}

export function popReg(reg: number, ctx: CompilerContext): void {
  if (reg >= 8) ctx.instructs.push(0x41);
  ctx.instructs.push(0x58 + (reg & 7));
}

// Patch a rel32 operand so the jump lands on `target` (an index into ctx.instructs).
export function patchJump(operand: number, target: number, ctx: CompilerContext): void {
  const codeLength = ctx.instructs.length;
  if (!Number.isSafeInteger(operand) || operand < 0 || operand + 4 > codeLength)
    throw new RangeError(`relative jump operand is outside emitted code: ${operand}`);
  if (!Number.isSafeInteger(target) || target < 0 || target > codeLength)
    throw new RangeError(`relative jump target is outside emitted code: ${target}`);

  const rel = target - (operand + 4);
  if (!Number.isInteger(rel) || rel < -0x80000000 || rel > 0x7fffffff)
    throw new RangeError(`relative jump out of range: ${rel}`);

  const bits = rel >>> 0;
  ctx.instructs.buffer[operand] = bits & 0xff;
  ctx.instructs.buffer[operand + 1] = (bits >>> 8) & 0xff;
  ctx.instructs.buffer[operand + 2] = (bits >>> 16) & 0xff;
  ctx.instructs.buffer[operand + 3] = (bits >>> 24) & 0xff;
}

// ─── encoding helpers ────────────────────────────────────────────────────
// REX prefix: W = 64-bit operand, R = extended reg field, B = extended r/m field.
function rex(w: boolean, r: boolean, b: boolean): number {
  return 0x40 | (w ? 8 : 0) | (r ? 4 : 0) | (b ? 1 : 0);
}

// ModRM byte for a register r/m operand: reg field = src, r/m field = dest.
function modrmRR(dest: number, src: number): number {
  return 0xc0 | ((src & 7) << 3) | (dest & 7);
}

// ─── mov ─────────────────────────────────────────────────────────────────
// mov r<reg>, imm32 when possible; otherwise movabs with the full safe integer.
export function movImm(reg: number, imm: number, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15) throw new RangeError(`invalid register: ${reg}`)
  if (!Number.isSafeInteger(imm)) throw new RangeError(`integer immediate is not safe: ${imm}`)

  if (imm >= 0 && imm <= 0x7fffffff) {
    if (reg < 8) ctx.instructs.push(0xb8 + reg);
    else ctx.instructs.push(0x41, 0xb8 + (reg & 7));
    ctx.instructs.push(imm & 0xff, (imm >>> 8) & 0xff, (imm >>> 16) & 0xff, (imm >>> 24) & 0xff);
    return;
  }

  // mov r/m64, imm32 sign-extends into the 64-bit destination and is
  // three bytes shorter than movabs for negative signed-32-bit constants.
  if (imm >= -0x80000000 && imm < 0) {
    ctx.instructs.push(reg < 8 ? 0x48 : 0x49, 0xc7, 0xc0 | (reg & 7));
    pushImm32(ctx.instructs, imm);
    return;
  }

  ctx.instructs.push(reg < 8 ? 0x48 : 0x49, 0xb8 + (reg & 7));
  let value = imm;
  for (let i = 0; i < 8; i++) {
    ctx.instructs.push(((value % 256) + 256) % 256);
    const byte = ((value % 256) + 256) % 256;
    value = (value - byte) / 256;
  }
}

// store an IEEE-754 binary64 payload in a general-purpose register. The
// compiler keeps floating values as their raw 64-bit representation between
// plugin calls; XMM operations convert only while computing.
export function movFloatImm(reg: number, value: number, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15) throw new RangeError(`invalid register: ${reg}`);
  const storage = new ArrayBuffer(8);
  const view = new DataView(storage);
  view.setFloat64(0, value, true);
  ctx.instructs.push(reg < 8 ? 0x48 : 0x49, 0xb8 + (reg & 7));
  for (let i = 0; i < 8; i++) ctx.instructs.push(view.getUint8(i));
}

// movq xmm, r64 / movq r64, xmm.
export function movQXmmFromReg(xmm: number, gpr: number, ctx: CompilerContext): void {
  ctx.instructs.push(0x66, rex4(true, xmm >= 8, false, gpr >= 8), 0x0f, 0x6e, modrmRR(gpr, xmm));
}

export function movQRegFromXmm(gpr: number, xmm: number, ctx: CompilerContext): void {
  ctx.instructs.push(0x66, rex4(true, xmm >= 8, false, gpr >= 8), 0x0f, 0x7e, modrmRR(gpr, xmm));
}

// cvtsi2sd xmm, r64; used when an integer-valued JS number enters a float op.
export function cvtsi2sd(xmm: number, gpr: number, ctx: CompilerContext): void {
  ctx.instructs.push(0xf2, rex4(true, xmm >= 8, false, gpr >= 8), 0x0f, 0x2a, modrmRR(gpr, xmm));
}

// maxsd xmmDest, xmmSrc.
export function maxSd(dest: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(0xf2, rex4(false, dest >= 8, false, src >= 8), 0x0f, 0x5f, modrmRR(src, dest));
}


export function floatBinary(op: "add" | "sub" | "mul" | "div", dest: number, src: number, ctx: CompilerContext): void {
  const opcode = op === "add" ? 0x58 : op === "sub" ? 0x5c : op === "mul" ? 0x59 : 0x5e;
  ctx.instructs.push(0xf2, rex4(false, dest >= 8, false, src >= 8), 0x0f, opcode, modrmRR(src, dest));
}

export function ucomisd(left: number, right: number, ctx: CompilerContext): void {
  ctx.instructs.push(0x66, rex4(false, left >= 8, false, right >= 8), 0x0f, 0x2e, modrmRR(right, left));
}

export function floatNeg(reg: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex4(true, false, false, reg >= 8), 0x0f, 0xba, 0xf8 | (reg & 7), 0x3f); // btc r64, 63
}

// mov r<dest>, r<src>
export function movReg(dest: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, src >= 8, dest >= 8), 0x89, modrmRR(dest, src));
}

// ─── arithmetic ──────────────────────────────────────────────────────────
// add/sub r/m64, imm32 -> REX.W 81 /<ext> id
function immOp(ext: number, reg: number, imm: number, ctx: CompilerContext): void {
  assertSigned32(imm, "arithmetic immediate");
  if (imm >= -128 && imm <= 127) {
    ctx.instructs.push(rex(true, false, reg >= 8), 0x83, 0xc0 | (ext << 3) | (reg & 7), imm & 0xff);
    return;
  }
  ctx.instructs.push(
    rex(true, false, reg >= 8), 0x81, 0xc0 | (ext << 3) | (reg & 7),
    imm & 0xff, (imm >> 8) & 0xff, (imm >> 16) & 0xff, (imm >> 24) & 0xff,
  );
}

export function addImm(reg: number, imm: number, ctx: CompilerContext): void {
  immOp(0, reg, imm, ctx);
}

export function subImm(reg: number, imm: number, ctx: CompilerContext): void {
  immOp(5, reg, imm, ctx);
}

// JavaScript bitwise operators convert both operands to Int32 first.
export function bitwise32Reg(op: "and" | "or" | "xor", dest: number, src: number, ctx: CompilerContext): void {
  if (!Number.isInteger(dest) || dest < 0 || dest > 15 ||
      !Number.isInteger(src) || src < 0 || src > 15)
    throw new RangeError("invalid 32-bit bitwise register");
  const opcode = op === "and" ? 0x21 : op === "or" ? 0x09 : 0x31;
  ctx.instructs.push(rex(false, src >= 8, dest >= 8), opcode, modrmRR(dest, src));
}

export function bitwise32Imm(
  op: "and" | "or" | "xor", reg: number, imm: number, ctx: CompilerContext,
): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15 ||
      !Number.isSafeInteger(imm) || imm < 0 || imm > 0xffffffff)
    throw new RangeError("invalid 32-bit bitwise immediate");
  const extension = op === "and" ? 4 : op === "or" ? 1 : 6;
  ctx.instructs.push(
    rex(false, false, reg >= 8), 0x81, 0xc0 | (extension << 3) | (reg & 7),
    imm & 0xff, (imm >>> 8) & 0xff, (imm >>> 16) & 0xff, (imm >>> 24) & 0xff,
  );
}

// and/or/xor r/m64, imm32 -> REX.W 81 /4,/1,/6
export function bitwiseImm(op: "and" | "or" | "xor", reg: number, imm: number, ctx: CompilerContext): void {
  immOp(op === "and" ? 4 : op === "or" ? 1 : 6, reg, imm, ctx);
}

// add/sub r/m64, r64 -> REX.W 01/29 /r
export function addReg(dest: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, src >= 8, dest >= 8), 0x01, modrmRR(dest, src));
}

export function subReg(dest: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, src >= 8, dest >= 8), 0x29, modrmRR(dest, src));
}

// imul r64, r/m64 -> REX.W 0f af /r  (reg field is the destination)
export function imulReg(dest: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, dest >= 8, src >= 8), 0x0f, 0xaf, modrmRR(src, dest));
}

// Integer bitwise operations used by computed array indexes.
export function bitwiseReg(op: "and" | "or" | "xor", dest: number, src: number, ctx: CompilerContext): void {
  const opcode = op === "and" ? 0x21 : op === "or" ? 0x09 : 0x31;
  ctx.instructs.push(rex(true, src >= 8, dest >= 8), opcode, modrmRR(dest, src));
}

// imul r64, r/m64, imm32 -> REX.W 69 /r id
export function imulImm(reg: number, imm: number, ctx: CompilerContext): void {
  assertSigned32(imm, "multiply immediate");
  if (imm >= -128 && imm <= 127) {
    ctx.instructs.push(rex(true, reg >= 8, reg >= 8), 0x6b, modrmRR(reg, reg), imm & 0xff);
    return;
  }
  ctx.instructs.push(
    rex(true, reg >= 8, reg >= 8), 0x69, modrmRR(reg, reg),
    imm & 0xff, (imm >> 8) & 0xff, (imm >> 16) & 0xff, (imm >> 24) & 0xff,
  );
}

// shl r/m64, imm8 -> REX.W c1 /4 ib
export function shiftLeftImm(reg: number, amount: number, ctx: CompilerContext): void {
  if (!Number.isInteger(amount) || amount < 1 || amount > 63)
    throw new RangeError(`invalid 64-bit shift amount: ${amount}`);
  ctx.instructs.push(rex(true, false, reg >= 8), 0xc1, 0xe0 | (reg & 7), amount);
}

// sar r/m64, imm8 -> REX.W c1 /7 ib
export function shiftRightArithmeticImm(reg: number, amount: number, ctx: CompilerContext): void {
  if (!Number.isInteger(amount) || amount < 1 || amount > 63)
    throw new RangeError(`invalid 64-bit arithmetic shift amount: ${amount}`);
  ctx.instructs.push(rex(true, false, reg >= 8), 0xc1, 0xf8 | (reg & 7), amount);
}

// JavaScript bitwise shifts operate on signed/unsigned 32-bit values.
function shift32Immediate(reg: number, extension: number, amount: number, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15 ||
      !Number.isInteger(amount) || amount < 0 || amount > 31)
    throw new RangeError("invalid 32-bit shift operand");
  if (amount === 0) return;
  ctx.instructs.push(rex(false, false, reg >= 8), 0xc1, 0xc0 | (extension << 3) | (reg & 7), amount);
}

function shift32ByCl(reg: number, extension: number, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15)
    throw new RangeError("invalid 32-bit shift register");
  ctx.instructs.push(rex(false, false, reg >= 8), 0xd3, 0xc0 | (extension << 3) | (reg & 7));
}

export function shiftLeft32Imm(reg: number, amount: number, ctx: CompilerContext): void {
  shift32Immediate(reg, 4, amount, ctx);
}

export function shiftRight32ArithmeticImm(reg: number, amount: number, ctx: CompilerContext): void {
  shift32Immediate(reg, 7, amount, ctx);
}

export function shiftRight32LogicalImm(reg: number, amount: number, ctx: CompilerContext): void {
  shift32Immediate(reg, 5, amount, ctx);
}

export function shiftLeft32Cl(reg: number, ctx: CompilerContext): void {
  shift32ByCl(reg, 4, ctx);
}

export function shiftRight32ArithmeticCl(reg: number, ctx: CompilerContext): void {
  shift32ByCl(reg, 7, ctx);
}

export function shiftRight32LogicalCl(reg: number, ctx: CompilerContext): void {
  shift32ByCl(reg, 5, ctx);
}

// MOVSXD r64, r/m32 converts signed JavaScript Int32 results back to the
// compiler's 64-bit integer representation.
export function signExtend32To64(reg: number, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15)
    throw new RangeError("invalid sign-extension register");
  ctx.instructs.push(rex(true, reg >= 8, reg >= 8), 0x63, modrmRR(reg, reg));
}

// lea r64, [r64 + r64*scale] computes (scale + 1) * reg without changing flags.
export function leaScaleAdd(reg: number, scale: 2 | 4 | 8, ctx: CompilerContext): void {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15) {
    throw new RangeError("scaled LEA register must be in the range rax-r15");
  }
  if ((reg & 7) === 4 && reg < 8) throw new RangeError("stack pointer cannot be used as an index");
  if (scale !== 2 && scale !== 4 && scale !== 8) {
    throw new RangeError("scaled LEA scale must be 2, 4, or 8");
  }
  const scaleBits = scale === 2 ? 1 : scale === 4 ? 2 : 3;
  // Use the arithmetic register as both SIB base and index. REX.X extends
  // the index to r8-r15; REX.B independently extends the base.
  const low = reg & 7;
  const mod = low === 5 ? 1 : 0; // rbp/r13 need disp8=0 instead of RIP-relative.
  ctx.instructs.push(
    rex4(true, reg >= 8, reg >= 8, reg >= 8),
    0x8d,
    (mod << 6) | (low << 3) | 4,
    (scaleBits << 6) | (low << 3) | low,
  );
  if (mod === 1) ctx.instructs.push(0);
}

// neg r/m64 -> REX.W f7 /3
export function neg(reg: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, false, reg >= 8), 0xf7, 0xc0 | (3 << 3) | (reg & 7));
}

// not r/m64 -> REX.W f7 /2
export function bitwiseNot(reg: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, false, reg >= 8), 0xf7, 0xc0 | (2 << 3) | (reg & 7));
}

// JavaScript bitwise NOT operates on signed 32-bit integers.
export function bitwiseNot32(reg: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(false, false, reg >= 8), 0xf7, 0xd0 | (reg & 7));
  ctx.instructs.push(rex(true, reg >= 8, reg >= 8), 0x63, 0xc0 | ((reg & 7) << 3) | (reg & 7));
}

// Signed division: dest = lhs / divisor, or lhs % divisor when `mod`.
// Uses the implicit rdx:rax dividend, so it clobbers rax and rdx.
export function divMod(dest: number, lhs: number, divisor: number, mod: boolean, ctx: CompilerContext): void {
  movReg(0, lhs, ctx);                        // mov rax, lhs
  ctx.instructs.push(0x48, 0x99);                 // cqo (sign-extend rax into rdx:rax)
  ctx.instructs.push(rex(true, false, divisor >= 8), 0xf7, 0xc0 | (7 << 3) | (divisor & 7)); // idiv divisor
  movReg(dest, mod ? 2 : 0, ctx);             // mov dest, rdx/rax
}

// ─── memory operands ─────────────────────────────────────────────────────
// Push ModRM (+SIB) + displacement for `[base + disp]`, with `regField` in the
// register position. Caller pushes REX/opcode first (so it can set REX.R/B).
function pushMemOperand(regField: number, base: number, disp: number, ctx: CompilerContext): void {
  assertSigned32(disp, "memory displacement");
  let mod: number = 0;
  let dispSize: number = 0;
  if (disp === 0 && (base & 7) !== 5) { mod = 0; dispSize = 0; }
  else if (disp >= -128 && disp <= 127) { mod = 1; dispSize = 1; }
  else { mod = 2; dispSize = 4; }

  ctx.instructs.push(((mod << 6) | ((regField & 7) << 3) | ((base & 7) === 4 ? 4 : (base & 7))) & 0xff);
  if ((base & 7) === 4) ctx.instructs.push((0 << 6) | (4 << 3) | (base & 7)); // scale=1, no index, base
  if (dispSize === 1) ctx.instructs.push(disp & 0xff);
  else if (dispSize === 4) ctx.instructs.push(disp & 0xff, (disp >> 8) & 0xff, (disp >> 16) & 0xff, (disp >> 24) & 0xff);
}

// mov r<dest>, [base + disp] -> REX.W 8B /r
export function load(dest: number, base: number, disp: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, dest >= 8, base >= 8), 0x8b);
  pushMemOperand(dest, base, disp, ctx);
}

// mov [base + disp], r<src> -> REX.W 89 /r
export function store(base: number, disp: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(true, src >= 8, base >= 8), 0x89);
  pushMemOperand(src, base, disp, ctx);
}

// movzx r<dest>, byte [base + disp] -> 0F B6 /r
export function loadByte(dest: number, base: number, disp: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(false, dest >= 8, base >= 8), 0x0f, 0xb6);
  pushMemOperand(dest, base, disp, ctx);
}

// mov byte [base + disp], r<src> -> 88 /r (low 8 bits of src)
export function storeByte(base: number, disp: number, src: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(false, src >= 8, base >= 8), 0x88);
  pushMemOperand(src, base, disp, ctx);
}

// mov byte [base + disp], imm8 -> C6 /0 ib
export function storeByteImm(base: number, disp: number, imm: number, ctx: CompilerContext): void {
  ctx.instructs.push(rex(false, false, base >= 8), 0xc6);
  pushMemOperand(0, base, disp, ctx);
  ctx.instructs.push(imm & 0xff);
}

// movzx r<dest>, byte [base + index] -> 0F B6 /r (SIB, no displacement).
// `index` must not be rsp/r12 (encoded as "no index").
export function loadByteIndexed(dest: number, base: number, index: number, ctx: CompilerContext): void {
  ctx.instructs.push(
    0x40 | (dest >= 8 ? 4 : 0) | (index >= 8 ? 2 : 0) | (base >= 8 ? 1 : 0),
    0x0f, 0xb6,
    0x04 | ((dest & 7) << 3),                              // mod=00, reg=dest, rm=100 (SIB)
    ((index & 7) << 3) | (base & 7),                       // scale=1, index, base
  );
}

// cmp byte [base + index], imm8 -> 80 /7 ib. The indexed address is kept
// register-only so string scans can compare bytes without a temporary buffer.
export function cmpByteIndexedImm(base: number, index: number, imm: number, ctx: CompilerContext): void {
  if (index < 0 || index > 15 || (index & 7) === 4)
    throw new RangeError(`invalid indexed byte comparison register: ${index}`);
  if (!Number.isInteger(imm) || imm < 0 || imm > 0xff)
    throw new RangeError(`byte comparison immediate is out of range: ${imm}`);
  const forceDisp = (base & 7) === 5;
  ctx.instructs.push(
    0x40 | (index >= 8 ? 2 : 0) | (base >= 8 ? 1 : 0),
    0x80,
    (forceDisp ? 0x40 : 0) | 0x3c,
    ((index & 7) << 3) | (base & 7),
  );
  if (forceDisp) ctx.instructs.push(0);
  ctx.instructs.push(imm);
}

// ─── typed-array element access ──────────────────────────────────────────
// Element loads/stores for typed arrays driven by the element width `size`
// (1/2/4/8 bytes); `signed` only affects sub-word loads (movsx vs movzx).
// The index is either folded into the displacement (constant index) or fed
// through the SIB scale factor (runtime index * size).

// SIB form: [base + index * 2^scaleBits], with no displacement (disp8=0 for
// rbp/r13, whose mod=00 encoding means RIP-relative).
function pushSibOperand(regField: number, base: number, index: number, scaleBits: number, ctx: CompilerContext): void {
  const mod = (base & 7) === 5 ? 1 : 0;
  ctx.instructs.push(((mod << 6) | ((regField & 7) << 3) | 4) & 0xff);
  ctx.instructs.push(((scaleBits & 3) << 6) | ((index & 7) << 3) | (base & 7));
  if ((base & 7) === 5) ctx.instructs.push(0);
}

function rex4(w: boolean, r: boolean, x: boolean, b: boolean): number {
  return 0x40 | (w ? 8 : 0) | (r ? 4 : 0) | (x ? 2 : 0) | (b ? 1 : 0);
}

// [base + disp] element load into a 64-bit register.
export function loadElem(dest: number, base: number, disp: number, size: number, signed: boolean, ctx: CompilerContext): void {
  if (size === 8) {
    ctx.instructs.push(rex4(true, dest >= 8, false, base >= 8), 0x8b);
  } else if (size === 4) {
    if (signed) ctx.instructs.push(rex4(true, dest >= 8, false, base >= 8), 0x63);   // movsxd
    else ctx.instructs.push(rex4(false, dest >= 8, false, base >= 8), 0x8b);         // mov r32
  } else {
    // Signed sub-word loads need REX.W so movsx sign-extends to all 64 bits.
    ctx.instructs.push(rex4(signed, dest >= 8, false, base >= 8), 0x0f,
      size === 1 ? (signed ? 0xbe : 0xb6) : (signed ? 0xbf : 0xb7));
  }
  pushMemOperand(dest, base, disp, ctx);
}

// [base + disp] element store, copying the low `size` bytes of `src`.
export function storeElem(base: number, disp: number, src: number, size: number, ctx: CompilerContext): void {
  if (size === 8) ctx.instructs.push(rex4(true, src >= 8, false, base >= 8), 0x89);
  else if (size === 4) ctx.instructs.push(rex4(false, src >= 8, false, base >= 8), 0x89);
  else if (size === 2) ctx.instructs.push(0x66, rex4(false, src >= 8, false, base >= 8), 0x89);
  else ctx.instructs.push(rex4(false, src >= 8, false, base >= 8), 0x88);
  pushMemOperand(src, base, disp, ctx);
}

// [base + disp] element store of an immediate (sign-extended for 4/8 bytes).
export function storeElemImm(base: number, disp: number, imm: number, size: number, ctx: CompilerContext): void {
  if (size === 8) {
    if (Number.isSafeInteger(imm) && imm >= -0x80000000 && imm <= 0x7fffffff) {
      ctx.instructs.push(rex4(true, false, false, base >= 8), 0xc7);
      pushMemOperand(0, base, disp, ctx);
      pushImm32(ctx.instructs, imm);
    } else {
      // x86 has no mov-r/m64, imm64 encoding. load the whole safe integer into
      // a scratch register, then store it, so array/object data is not narrowed.
      movImm(0, imm, ctx);
      storeElem(base, disp, 0, size, ctx);
    }
  } else if (size === 4) {
    ctx.instructs.push(rex4(false, false, false, base >= 8), 0xc7);
    pushMemOperand(0, base, disp, ctx);
    pushU32Bits(ctx.instructs, imm); // typed-array width conversion is intentionally modulo 2^32
  } else if (size === 2) {
    ctx.instructs.push(0x66, rex4(false, false, false, base >= 8), 0xc7);
    pushMemOperand(0, base, disp, ctx);
    ctx.instructs.push(toUintN(imm, 16) & 0xff, (toUintN(imm, 16) >>> 8) & 0xff);
  } else if (size === 1) {
    ctx.instructs.push(rex4(false, false, false, base >= 8), 0xc6);
    pushMemOperand(0, base, disp, ctx);
    ctx.instructs.push(toUintN(imm, 8)); // typed-array width conversion is intentionally modulo 2^8
  } else throw new RangeError(`unsupported element width: ${size}`);
}

// [base + index * size] element load (runtime index).
export function loadElemIndexed(dest: number, base: number, index: number, size: number, signed: boolean, ctx: CompilerContext): void {
  if (size === 8) ctx.instructs.push(rex4(true, dest >= 8, index >= 8, base >= 8), 0x8b);
  else if (size === 4) {
    if (signed) ctx.instructs.push(rex4(true, dest >= 8, index >= 8, base >= 8), 0x63);
    else ctx.instructs.push(rex4(false, dest >= 8, index >= 8, base >= 8), 0x8b);
  } else {
    // Signed sub-word loads need REX.W so movsx sign-extends to all 64 bits.
    ctx.instructs.push(rex4(signed, dest >= 8, index >= 8, base >= 8), 0x0f,
      size === 1 ? (signed ? 0xbe : 0xb6) : (signed ? 0xbf : 0xb7));
  }
  pushSibOperand(dest, base, index, size === 8 ? 3 : size === 4 ? 2 : size === 2 ? 1 : 0, ctx);
}

// [base + index * size] element store (runtime index).
export function storeElemIndexed(base: number, index: number, src: number, size: number, ctx: CompilerContext): void {
  if (size === 8) ctx.instructs.push(rex4(true, src >= 8, index >= 8, base >= 8), 0x89);
  else if (size === 4) ctx.instructs.push(rex4(false, src >= 8, index >= 8, base >= 8), 0x89);
  else if (size === 2) ctx.instructs.push(0x66, rex4(false, src >= 8, index >= 8, base >= 8), 0x89);
  else ctx.instructs.push(rex4(false, src >= 8, index >= 8, base >= 8), 0x88);
  pushSibOperand(src, base, index, size === 8 ? 3 : size === 4 ? 2 : size === 2 ? 1 : 0, ctx);
}

function pushImm32(ins: Bytes, imm: number): void {
  assertSigned32(imm, "stored immediate");
  ins.push(imm & 0xff, (imm >> 8) & 0xff, (imm >> 16) & 0xff, (imm >> 24) & 0xff);
}

function pushU32Bits(ins: Bytes, value: number): void {
  const bits = toUintN(value, 32);
  ins.push(bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff);
}

function toUintN(value: number, width: number): number {
  if (!Number.isFinite(value)) return 0;
  const modulus = width === 32 ? 0x100000000 : width === 16 ? 0x10000 : 0x100;
  const truncated = value - value % 1 % modulus;
  return truncated < 0 ? truncated + modulus : truncated;
}

function assertSigned32(value: number, what: string): void {
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff)
    throw new RangeError(`${what} out of signed 32-bit range: ${value}`)
}

// Compatibility export for codegen modules that still import name loads here.
// The implementation lives with local binding storage; the ESM cycle is safe
// because both modules only consume the imported functions when called.
export { loadNameLocation } from "./local-storage";
