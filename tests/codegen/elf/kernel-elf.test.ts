import { readFileSync, rmSync } from "fs";
import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { movPatch, PATCH_PC32 } from "../../../node_modules/codegen/patch";
import { writeKernelObject } from "../../../node_modules/codegen/kernel-elf";

function u16(bytes: Buffer, offset: number): number {
  return bytes.readUInt16LE(offset);
}
function u32(bytes: Buffer, offset: number): number {
  return bytes.readUInt32LE(offset);
}
function u64(bytes: Buffer, offset: number): bigint {
  return bytes.readBigUInt64LE(offset);
}

test("kernel codegen writes an x86-64 relocatable module object", () => {
  const path = `/tmp/onde-kernel-elf-${process.pid}-${Date.now()}.o`;
  const ctx = createContext();
  ctx.kernelMode = true;
  ctx.instructs.push(0x90);
  try {
    writeKernelObject(path, ctx);
    const bytes = readFileSync(path);
    expect(bytes.subarray(0, 4).toString("hex")).toBe("7f454c46");
    expect(u16(bytes, 16)).toBe(1); // ET_REL
    expect(u16(bytes, 18)).toBe(62); // EM_X86_64
    expect(u16(bytes, 60)).toBe(8); // null + seven sections
    expect(u16(bytes, 62)).toBe(7); // .shstrtab
  } finally {
    rmSync(path, { force: true });
  }
});

test("kernel data addresses use RIP-relative relocations", () => {
  const path = `/tmp/onde-kernel-reloc-${process.pid}-${Date.now()}.o`;
  const ctx = createContext();
  ctx.kernelMode = true;
  ctx.internPool.push(0, 0, 0);
  movPatch(0, 2, ctx);
  expect(ctx.patchKinds[0]).toBe(PATCH_PC32);
  try {
    writeKernelObject(path, ctx);
    const bytes = readFileSync(path);
    const sectionHeaderOffset = Number(u64(bytes, 40));
    const relaHeader = sectionHeaderOffset + 3 * 64;
    const relaOffset = Number(u64(bytes, relaHeader + 24));
    expect(u32(bytes, relaHeader + 4)).toBe(4); // SHT_RELA
    expect(u64(bytes, relaOffset)).toBe(3n); // displacement starts after LEA opcode
    expect(u64(bytes, relaOffset + 8)).toBe((2n << 32n) | 2n); // .data + R_X86_64_PC32
    expect(BigInt.asIntN(64, u64(bytes, relaOffset + 16))).toBe(-2n);
  } finally {
    rmSync(path, { force: true });
  }
});

test("kernel codegen rejects userspace syscalls and absolute data patches", () => {
  const syscallPath = `/tmp/onde-kernel-syscall-${process.pid}-${Date.now()}.o`;
  const absolutePath = `/tmp/onde-kernel-absolute-${process.pid}-${Date.now()}.o`;
  const syscall = createContext();
  syscall.kernelMode = true;
  syscall.instructs.push(0x0f, 0x05);
  const absolute = createContext();
  absolute.kernelMode = true;
  absolute.instructs.push(0, 0, 0, 0);
  absolute.patchOffsets.push(0);
  absolute.patchIndexes.push(0);
  absolute.patchKinds.push(0);
  try {
    expect(() => writeKernelObject(syscallPath, syscall)).toThrow(/userspace syscall/);
    expect(() => writeKernelObject(absolutePath, absolute)).toThrow(/RIP-relative/);
  } finally {
    rmSync(syscallPath, { force: true });
    rmSync(absolutePath, { force: true });
  }
});
