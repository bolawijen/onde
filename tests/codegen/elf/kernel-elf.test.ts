import { readFileSync, rmSync } from "fs";
import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { movPatch, PATCH_PC32 } from "../../../node_modules/codegen/patch";
import {
  readKernelModuleLayout, writeKernelModule,
  type KernelModuleAbi,
} from "../../../node_modules/codegen/kernel-elf";

const ABI: KernelModuleAbi = {
  moduleSize: 128,
  nameOffset: 0,
  initOffset: 64,
  exitOffset: 72,
  vermagic: "6.12.0 SMP mod_unload",
};

function u16(bytes: Buffer, offset: number): number {
  return bytes.readUInt16LE(offset);
}
function u32(bytes: Buffer, offset: number): number {
  return bytes.readUInt32LE(offset);
}
function u64(bytes: Buffer, offset: number): bigint {
  return bytes.readBigUInt64LE(offset);
}

function sectionTable(bytes: Buffer): Map<string, { header: number; offset: number; size: number }> {
  const shoff = Number(u64(bytes, 40));
  const shnum = u16(bytes, 60);
  const shstrIndex = u16(bytes, 62);
  const shstrHeader = shoff + shstrIndex * 64;
  const shstrOffset = Number(u64(bytes, shstrHeader + 24));
  const shstrSize = Number(u64(bytes, shstrHeader + 32));
  const names = bytes.subarray(shstrOffset, shstrOffset + shstrSize);
  const result = new Map<string, { header: number; offset: number; size: number }>();
  for (let index = 1; index < shnum; index++) {
    const header = shoff + index * 64;
    const nameOffset = u32(bytes, header);
    const end = names.indexOf(0, nameOffset);
    const name = names.toString("utf8", nameOffset, end);
    result.set(name, {
      header,
      offset: Number(u64(bytes, header + 24)),
      size: Number(u64(bytes, header + 32)),
    });
  }
  return result;
}

function makeBtf(): Buffer {
  const strings = Buffer.from("\0module\0name\0init\0exit\0", "utf8");
  const stringOffsets = { module: 1, name: 8, init: 13, exit: 18 };
  const records: Buffer[] = [];
  const header = Buffer.alloc(24);

  // BTF_KIND_INT char (type id 1).
  const intType = Buffer.alloc(16);
  intType.writeUInt32LE(1 << 24, 4);
  intType.writeUInt32LE(1, 8);
  records.push(intType);

  // BTF_KIND_ARRAY char[64] (type id 2).
  const arrayType = Buffer.alloc(24);
  arrayType.writeUInt32LE(3 << 24, 4);
  arrayType.writeUInt32LE(1, 12);
  arrayType.writeUInt32LE(1, 16);
  arrayType.writeUInt32LE(64, 20);
  records.push(arrayType);

  // BTF_KIND_PTR (type id 3).
  const pointerType = Buffer.alloc(12);
  pointerType.writeUInt32LE(2 << 24, 4);
  pointerType.writeUInt32LE(1, 8);
  records.push(pointerType);

  // BTF_KIND_STRUCT module (type id 4), size 128.
  const moduleType = Buffer.alloc(12 + 3 * 12);
  moduleType.writeUInt32LE(stringOffsets.module, 0);
  moduleType.writeUInt32LE((4 << 24) | 3, 4);
  moduleType.writeUInt32LE(128, 8);
  const members = [
    [stringOffsets.name, 2, 0],
    [stringOffsets.init, 3, 64 * 8],
    [stringOffsets.exit, 3, 72 * 8],
  ];
  for (let index = 0; index < members.length; index++) {
    const offset = 12 + index * 12;
    moduleType.writeUInt32LE(members[index][0], offset);
    moduleType.writeUInt32LE(members[index][1], offset + 4);
    moduleType.writeUInt32LE(members[index][2], offset + 8);
  }
  records.push(moduleType);

  const types = Buffer.concat(records);
  header.writeUInt16LE(0xeb9f, 0);
  header.writeUInt8(1, 2);
  header.writeUInt32LE(24, 4);
  header.writeUInt32LE(0, 8);
  header.writeUInt32LE(types.length, 12);
  header.writeUInt32LE(types.length, 16);
  header.writeUInt32LE(strings.length, 20);
  return Buffer.concat([header, types, strings]);
}

test("kernel ABI layout is read from the kernel BTF struct module", () => {
  expect(readKernelModuleLayout(makeBtf())).toEqual({
    moduleSize: 128,
    nameOffset: 0,
    initOffset: 64,
    exitOffset: 72,
  });
});

test("kernel codegen writes the final module ELF directly to a .ko path", () => {
  const output = `/tmp/onde-kernel-${process.pid}-${Date.now()}.ko`;
  const ctx = createContext();
  ctx.kernelMode = true;
  ctx.instructs.push(0x90);
  try {
    writeKernelModule(output, ctx, ABI);
    const bytes = readFileSync(output);
    expect(bytes.subarray(0, 4).toString("hex")).toBe("7f454c46");
    expect(u16(bytes, 16)).toBe(1); // ET_REL
    expect(u16(bytes, 18)).toBe(62); // EM_X86_64
    expect(u16(bytes, 60)).toBe(10); // null + nine sections

    const sections = sectionTable(bytes);
    const moduleSection = sections.get(".gnu.linkonce.this_module");
    const modinfoSection = sections.get(".modinfo");
    const moduleRelocations = sections.get(".rela.gnu.linkonce.this_module");
    expect(moduleSection).toBeDefined();
    expect(moduleSection!.size).toBe(ABI.moduleSize);
    expect(moduleRelocations!.size).toBe(2 * 24);
    expect(bytes.subarray(moduleSection!.offset, moduleSection!.offset + 8).toString()).toBe("ondering");
    const modinfo = bytes.toString("utf8", modinfoSection!.offset, modinfoSection!.offset + modinfoSection!.size);
    expect(modinfo).toContain("license=GPL\0");
    expect(modinfo).toContain(`vermagic=${ABI.vermagic}\0`);
  } finally {
    rmSync(output, { force: true });
  }
});

test("kernel codegen emits the basic module_layout CRC required by CONFIG_MODVERSIONS", () => {
  const output = `/tmp/onde-kernel-versions-${process.pid}-${Date.now()}.ko`;
  const ctx = createContext();
  ctx.kernelMode = true;
  try {
    writeKernelModule(output, ctx, {
      ...ABI,
      moduleLayoutCrc: 0x12345678,
    });
    const bytes = readFileSync(output);
    const sections = sectionTable(bytes);
    const versions = sections.get("__versions");
    expect(versions).toBeDefined();
    expect(versions!.size).toBe(64);
    expect(u64(bytes, versions!.offset)).toBe(0x12345678n);
    expect(bytes.toString("utf8", versions!.offset + 8, versions!.offset + 8 + 13))
      .toBe("module_layout");
  } finally {
    rmSync(output, { force: true });
  }
});

test("kernel codegen emits extended module_layout version metadata", () => {
  const output = `/tmp/onde-kernel-ext-versions-${process.pid}-${Date.now()}.ko`;
  const ctx = createContext();
  ctx.kernelMode = true;
  try {
    writeKernelModule(output, ctx, {
      ...ABI,
      moduleLayoutCrc: 0x87654321,
      extendedModversions: true,
    });
    const bytes = readFileSync(output);
    const sections = sectionTable(bytes);
    const crcs = sections.get("__version_ext_crcs");
    const names = sections.get("__version_ext_names");
    expect(crcs).toBeDefined();
    expect(names).toBeDefined();
    expect(u32(bytes, crcs!.offset)).toBe(0x87654321);
    expect(bytes.toString("utf8", names!.offset, names!.offset + names!.size))
      .toBe("module_layout\\0");
  } finally {
    rmSync(output, { force: true });
  }
});

test("kernel data addresses use RIP-relative data relocations", () => {
  const output = `/tmp/onde-kernel-reloc-${process.pid}-${Date.now()}.ko`;
  const ctx = createContext();
  ctx.kernelMode = true;
  ctx.internPool.push(0, 0, 0);
  movPatch(0, 2, ctx);
  expect(ctx.patchKinds[0]).toBe(PATCH_PC32);
  try {
    writeKernelModule(output, ctx, ABI);
    const bytes = readFileSync(output);
    const sections = sectionTable(bytes);
    const rela = sections.get(".rela.text")!;
    expect(u64(bytes, rela.offset)).toBe(3n);
    expect(u64(bytes, rela.offset + 8)).toBe((2n << 32n) | 2n);
    expect(BigInt.asIntN(64, u64(bytes, rela.offset + 16))).toBe(-2n);
  } finally {
    rmSync(output, { force: true });
  }
});

test("kernel codegen rejects userspace syscalls and absolute data patches", () => {
  const syscallOutput = `/tmp/onde-kernel-syscall-${process.pid}-${Date.now()}.ko`;
  const absoluteOutput = `/tmp/onde-kernel-absolute-${process.pid}-${Date.now()}.ko`;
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
    expect(() => writeKernelModule(syscallOutput, syscall, ABI)).toThrow(/userspace syscall/);
    expect(() => writeKernelModule(absoluteOutput, absolute, ABI)).toThrow(/RIP-relative/);
  } finally {
    rmSync(syscallOutput, { force: true });
    rmSync(absoluteOutput, { force: true });
  }
});
