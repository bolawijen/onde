import { writeSync } from "fs";

export const ELF_CODE_OFFSET = 0xe8; // ELF64 header + three 56-byte program headers
export const ELF_DATA_ALIGNMENT = 0x1000;
export const ELF_BASE_ADDRESS = 0x400000;

export function alignElfDataOffset(codeFileSize: number): number {
  if (!Number.isSafeInteger(codeFileSize) || codeFileSize < ELF_CODE_OFFSET)
    throw new RangeError(`invalid ELF code file size: ${codeFileSize}`);
  return codeFileSize + (ELF_DATA_ALIGNMENT - codeFileSize % ELF_DATA_ALIGNMENT) % ELF_DATA_ALIGNMENT;
}

function writeElfU16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value / 256) & 0xff;
}
function writeElfU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value / 256) & 0xff;
  bytes[offset + 2] = (value / 65536) & 0xff;
  bytes[offset + 3] = (value / 16777216) & 0xff;
}
function writeElfU64(bytes: Uint8Array, offset: number, value: number): void {
  writeElfU32(bytes, offset, value % 0x1_0000_0000);
  writeElfU32(bytes, offset + 4, value / 0x1_0000_0000);
}
function writeProgramHeader(bytes: Uint8Array, offset: number, type: number, flags: number,
  fileOffset: number, fileSize: number): void {
  writeElfU32(bytes, offset, type);
  writeElfU32(bytes, offset + 4, flags);
  writeElfU64(bytes, offset + 8, fileOffset);
  writeElfU64(bytes, offset + 16, ELF_BASE_ADDRESS + fileOffset);
  writeElfU64(bytes, offset + 24, ELF_BASE_ADDRESS + fileOffset);
  writeElfU64(bytes, offset + 32, fileSize);
  writeElfU64(bytes, offset + 40, fileSize);
  writeElfU64(bytes, offset + 48, ELF_DATA_ALIGNMENT);
}

/** Write an ELF image with separate RX code and RW, non-executable data. */
function validateElfSize(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff)
    throw new RangeError(`ELF ${label} out of range: ${value}`);
}

/** Write an ELF image with separate RX code and RW, non-executable data. */
export function writeHeader(fd: number, codeFileSize: number, dataFileOffset: number, dataLength: number): void {
  validateElfSize(codeFileSize, "code size");
  validateElfSize(dataFileOffset, "data offset");
  validateElfSize(dataLength, "data size");
  if (codeFileSize < ELF_CODE_OFFSET || codeFileSize > dataFileOffset || dataFileOffset % ELF_DATA_ALIGNMENT !== 0)
    throw new RangeError("ELF code/data segments have an invalid layout");
  if (dataFileOffset + dataLength > 0xffffffff ||
      ELF_BASE_ADDRESS + dataFileOffset + dataLength > 0x1_0000_0000)
    throw new RangeError("ELF image exceeds the 32-bit absolute-address range");

  const header = new Uint8Array(ELF_CODE_OFFSET);
  header.set([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], 0);
  writeElfU16(header, 16, 2); // ET_EXEC
  writeElfU16(header, 18, 0x3e); // EM_X86_64
  writeElfU32(header, 20, 1); // EV_CURRENT
  // ELF e_entry is a virtual address, not a file offset; keep it inside the RX mapping.
  writeElfU64(header, 24, ELF_BASE_ADDRESS + ELF_CODE_OFFSET);
  writeElfU64(header, 32, 64); // program-header table
  writeElfU16(header, 52, 64); // ELF header size
  writeElfU16(header, 54, 56); // program-header entry size
  writeElfU16(header, 56, 3); // RX, RW, GNU_STACK
  writeProgramHeader(header, 64, 1, 5, 0, codeFileSize);
  writeProgramHeader(header, 120, 1, 6, dataFileOffset, dataLength);
  // PT_GNU_STACK: readable + writable, never executable; 16-byte alignment.
  writeElfU32(header, 176, 0x6474e551);
  writeElfU32(header, 180, 6);
  writeElfU64(header, 184, 0);
  writeElfU64(header, 192, 0);
  writeElfU64(header, 200, 0);
  writeElfU64(header, 208, 0);
  writeElfU64(header, 216, 0);
  writeElfU64(header, 224, 16);
  writeSync(fd, header);
}
