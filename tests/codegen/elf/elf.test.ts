import { chmodSync, closeSync, openSync, readFileSync, rmSync, writeSync } from "fs";
import { expect, test } from "bun:test";
import { alignElfDataOffset, ELF_BASE_ADDRESS, ELF_CODE_OFFSET, writeHeader } from "../../../node_modules/codegen/elf";

test("ELF maps code RX and data RW without executable permissions", () => {
  const path = `/tmp/onde-elf-${process.pid}-${Date.now()}`;
  const codeSize = ELF_CODE_OFFSET + 128;
  const dataOffset = alignElfDataOffset(codeSize);
  const fd = openSync(path, "w");
  try {
    writeHeader(fd, codeSize, dataOffset, 64);
  } finally {
    closeSync(fd);
  }

  try {
    const bytes = readFileSync(path);
    expect(bytes.readUInt16LE(56)).toBe(3);
    expect(bytes.readBigUInt64LE(24)).toBe(BigInt(ELF_BASE_ADDRESS + ELF_CODE_OFFSET));
    expect(bytes.readUInt32LE(64)).toBe(1);
    expect(bytes.readUInt32LE(68)).toBe(5);
    expect(bytes.readBigUInt64LE(64 + 8)).toBe(0n);
    expect(bytes.readBigUInt64LE(64 + 32)).toBe(BigInt(codeSize));

    const dataHeader = 64 + 56;
    expect(bytes.readUInt32LE(dataHeader)).toBe(1);
    expect(bytes.readUInt32LE(dataHeader + 4)).toBe(6);
    expect(bytes.readBigUInt64LE(dataHeader + 8)).toBe(BigInt(dataOffset));
    expect(bytes.readBigUInt64LE(dataHeader + 16)).toBe(BigInt(ELF_BASE_ADDRESS + dataOffset));
    expect(bytes.readBigUInt64LE(dataHeader + 32)).toBe(64n);

    const stackHeader = dataHeader + 56;
    expect(bytes.readUInt32LE(stackHeader)).toBe(0x6474e551);
    expect(bytes.readUInt32LE(stackHeader + 4)).toBe(6);
    expect(bytes.readBigUInt64LE(stackHeader + 48)).toBe(16n);
  } finally {
    rmSync(path, { force: true });
  }
});

test("ELF data segment offset is page-aligned after code", () => {
  const offset = alignElfDataOffset(ELF_CODE_OFFSET + 4097);
  expect(offset % 0x1000).toBe(0);
  expect(offset).toBeGreaterThanOrEqual(ELF_CODE_OFFSET + 4097);
});

test("ELF rejects overlapping or unaligned segments", () => {
  const path = `/tmp/onde-elf-invalid-${process.pid}-${Date.now()}`;
  const fd = openSync(path, "w");
  try {
    expect(() => writeHeader(fd, ELF_CODE_OFFSET + 8, ELF_CODE_OFFSET + 8, 8)).toThrow(RangeError);
    expect(() => writeHeader(fd, ELF_CODE_OFFSET + 8, 0x1001, 8)).toThrow(RangeError);
  } finally {
    closeSync(fd);
    rmSync(path, { force: true });
  }
});

test("ELF entry point executes code at its mapped virtual address", async () => {
  const path = `/tmp/onde-elf-entry-${process.pid}-${Date.now()}`;
  const code = new Uint8Array([
    0xb8, 0x3c, 0x00, 0x00, 0x00, // mov eax, SYS_exit
    0x31, 0xff,                   // xor edi, edi
    0x0f, 0x05,                   // syscall
  ]);
  const codeSize = ELF_CODE_OFFSET + code.length;
  const fd = openSync(path, "w");
  try {
    writeHeader(fd, codeSize, alignElfDataOffset(codeSize), 0);
    writeSync(fd, code);
  } finally {
    closeSync(fd);
  }

  try {
    chmodSync(path, 0o755);
    const child = Bun.spawn([path], { stdout: "ignore", stderr: "pipe" });
    const exitCode = await child.exited;
    expect(exitCode).toBe(0);
  } finally {
    rmSync(path, { force: true });
  }
});

test("ELF 32-bit header fields preserve all four little-endian bytes", () => {
  const path = `/tmp/onde-elf-u32-${process.pid}-${Date.now()}`;
  const codeSize = 0x12345678;
  const dataOffset = 0x12346000;
  const dataLength = 0x3456;
  const fd = openSync(path, "w");
  try {
    writeHeader(fd, codeSize, dataOffset, dataLength);
  } finally {
    closeSync(fd);
  }

  try {
    const bytes = readFileSync(path);
    const codeHeader = 64;
    const dataHeader = codeHeader + 56;
    expect(bytes.readUInt32LE(codeHeader + 32)).toBe(codeSize);
    expect(bytes.readUInt32LE(codeHeader + 36)).toBe(0);
    expect(bytes.readUInt32LE(dataHeader + 8)).toBe(dataOffset);
    expect(bytes.readUInt32LE(dataHeader + 32)).toBe(dataLength);
  } finally {
    rmSync(path, { force: true });
  }
});

test("ELF 64-bit header fields preserve the high 32-bit word", () => {
  const path = `/tmp/onde-elf-high-${process.pid}-${Date.now()}`;
  const fd = openSync(path, "w");
  try {
    writeHeader(fd, ELF_CODE_OFFSET, 0xffc00000, 0);
  } finally {
    closeSync(fd);
  }

  try {
    const bytes = readFileSync(path);
    const dataHeader = 64 + 56;
    expect(bytes.readUInt32LE(dataHeader + 16)).toBe(0);
    expect(bytes.readUInt32LE(dataHeader + 20)).toBe(1);
    expect(bytes.readUInt32LE(dataHeader + 24)).toBe(0);
    expect(bytes.readUInt32LE(dataHeader + 28)).toBe(1);
  } finally {
    rmSync(path, { force: true });
  }
});
