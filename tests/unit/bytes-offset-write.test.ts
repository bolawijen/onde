import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { writeUint8At } from "../../node_modules/bytes/access";

test("Bytes writes a byte at an existing offset without changing length", () => {
  const bytes = new Bytes(Uint8Array.of(0, 0, 0), 3);
  writeUint8At(bytes, 1, 0x7f);
  expect(bytes.getUint8(1)).toBe(0x7f);
  expect(bytes.length).toBe(3);
});

test("Bytes rejects writes outside the existing logical range", () => {
  const bytes = new Bytes(Uint8Array.of(1, 2), 2);
  expect(() => writeUint8At(bytes, 2, 3)).toThrow(RangeError);
  expect(bytes.getUint8(0)).toBe(1);
  expect(bytes.getUint8(1)).toBe(2);
  expect(bytes.length).toBe(2);
});
