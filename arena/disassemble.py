#!/usr/bin/env python3
import struct
import sys
from pathlib import Path

ELF_CODE_OFFSET = 0xE8
ELF_HEADER_SIZE = 64
PROGRAM_HEADER_SIZE = 56
PT_LOAD = 1
PF_X = 1


def extract_code(image: bytes) -> tuple[bytes, int]:
    if len(image) < ELF_HEADER_SIZE or image[:4] != b"\x7fELF":
        raise ValueError("not an ELF image")
    if image[4:6] != b"\x02\x01":
        raise ValueError("expected little-endian ELF64")
    if struct.unpack_from("<H", image, 16)[0] != 2:
        raise ValueError("expected an executable ELF")
    if struct.unpack_from("<H", image, 18)[0] != 0x3E:
        raise ValueError("expected x86-64 ELF")

    entry = struct.unpack_from("<Q", image, 24)[0]
    phoff = struct.unpack_from("<Q", image, 32)[0]
    phentsize = struct.unpack_from("<H", image, 54)[0]
    phnum = struct.unpack_from("<H", image, 56)[0]
    if phentsize < PROGRAM_HEADER_SIZE or phnum == 0:
        raise ValueError("ELF has no valid program-header table")
    if phoff + phentsize * phnum > len(image):
        raise ValueError("ELF program-header table is truncated")

    for index in range(phnum):
        offset = phoff + index * phentsize
        kind, flags = struct.unpack_from("<II", image, offset)
        if kind != PT_LOAD or not flags & PF_X:
            continue
        file_offset, virtual_address = struct.unpack_from("<QQ", image, offset + 8)
        file_size, memory_size = struct.unpack_from("<QQ", image, offset + 32)
        entry_offset = entry - virtual_address
        code_offset = file_offset + entry_offset
        segment_end = file_offset + file_size
        if entry_offset < 0 or code_offset != ELF_CODE_OFFSET:
            raise ValueError("executable segment does not match ELF_CODE_OFFSET")
        if file_size > memory_size or segment_end > len(image):
            raise ValueError("executable segment is truncated")
        if segment_end <= code_offset:
            raise ValueError("executable segment contains no code")
        return image[code_offset:segment_end], entry

    raise ValueError("ELF has no executable PT_LOAD segment")


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: disassemble.py ELF OUTPUT", file=sys.stderr)
        return 2
    try:
        code, address = extract_code(Path(sys.argv[1]).read_bytes())
        Path(sys.argv[2]).write_bytes(code)
    except (OSError, ValueError, struct.error) as error:
        print(f"ELF disassembly input error: {error}", file=sys.stderr)
        return 1
    print(f"0x{address:x}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
