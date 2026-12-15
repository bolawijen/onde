import { writeSync } from "fs";

export const ELF_CODE_OFFSET = 0xe8; // ELF64 header + three 56-byte program headers
export const ELF_DATA_ALIGNMENT = 0x1000;
export const ELF_BASE_ADDRESS = 0x400000;

export function alignElfDataOffset(codeFileSize: number): number {
  if (!Number.isSafeInteger(codeFileSize) || codeFileSize < ELF_CODE_OFFSET)
    throw new RangeError(`invalid ELF code file size: ${codeFileSize}`);
  return Math.ceil(codeFileSize / ELF_DATA_ALIGNMENT) * ELF_DATA_ALIGNMENT;
}

function writeU16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}
function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}
function writeU64(bytes: Uint8Array, offset: number, value: number): void {
  writeU32(bytes, offset, value >>> 0);
  writeU32(bytes, offset + 4, Math.floor(value / 0x1_0000_0000));
}
function writeProgramHeader(bytes: Uint8Array, offset: number, type: number, flags: number,
  fileOffset: number, virtualAddress: number, fileSize: number, memorySize: number): void {
  writeU32(bytes, offset, type);
  writeU32(bytes, offset + 4, flags);
  writeU64(bytes, offset + 8, fileOffset);
  writeU64(bytes, offset + 16, virtualAddress);
  writeU64(bytes, offset + 24, virtualAddress);
  writeU64(bytes, offset + 32, fileSize);
  writeU64(bytes, offset + 40, memorySize);
  writeU64(bytes, offset + 48, ELF_DATA_ALIGNMENT);
}

/** Write an ELF image with separate RX code and RW, non-executable data. */
export function writeHeader(fd: number, codeFileSize: number, dataFileOffset: number, dataLength: number): void {
  for (const [label, value] of [["code size", codeFileSize], ["data offset", dataFileOffset], ["data size", dataLength]] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff)
      throw new RangeError(`ELF ${label} out of range: ${value}`);
  }
  if (codeFileSize < ELF_CODE_OFFSET || codeFileSize > dataFileOffset || dataFileOffset % ELF_DATA_ALIGNMENT !== 0)
    throw new RangeError("ELF code/data segments have an invalid layout");
  const fileSize = dataFileOffset + dataLength;
  if (fileSize > 0xffffffff || ELF_BASE_ADDRESS + fileSize > 0x1_0000_0000)
    throw new RangeError("ELF image exceeds the 32-bit absolute-address range");

  const header = new Uint8Array(ELF_CODE_OFFSET);
  header.set([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], 0);
  writeU16(header, 16, 2); // ET_EXEC
  writeU16(header, 18, 0x3e); // EM_X86_64
  writeU32(header, 20, 1); // EV_CURRENT
  writeU64(header, 24, ELF_CODE_OFFSET); // entry point
  writeU64(header, 32, 64); // program-header table
  writeU16(header, 52, 64); // ELF header size
  writeU16(header, 54, 56); // program-header entry size
  writeU16(header, 56, 3); // RX, RW, GNU_STACK
  writeProgramHeader(header, 64, 1, 5, 0, ELF_BASE_ADDRESS, codeFileSize, codeFileSize);
  writeProgramHeader(header, 120, 1, 6, dataFileOffset,
    ELF_BASE_ADDRESS + dataFileOffset, dataLength, dataLength);
  // PT_GNU_STACK: readable + writable, never executable.
  writeProgramHeader(header, 176, 0x6474e551, 6, 0, 0, 0, 0);
  writeSync(fd, header);
}
