import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { isBytesStorage, readU32, writeU32 } from "../../node_modules/codegen/arg-storage";
import createContext from "../../node_modules/codegen/context";
import { writeArgList } from "../../node_modules/codegen/args";

test("u32 storage rejects objects that imitate Uint8Array shape", () => {
  const bytes = new Bytes(4);
  bytes.setUint32(0x12345678);
  bytes.buffer = { 0: 0x78, 1: 0x56, 2: 0x34, 3: 0x12, length: 4, byteLength: 4 } as unknown as Uint8Array;

  expect(isBytesStorage(bytes)).toBe(false);
  expect(readU32(bytes, 0)).toBeUndefined();
  expect(() => writeU32(bytes, 0, 0xabcdef01)).toThrow("invalid backing storage");
  expect(bytes.length).toBe(4);
});

test("argument-list writer rejects shape-compatible byte storage before metadata writes", () => {
  const ctx = createContext();
  ctx.argKinds.buffer = { length: 0, byteLength: 0 } as unknown as Uint8Array;

  expect(() => writeArgList(1, ctx)).toThrow("invalid argument-list byte storage");
  expect(ctx.callArgStarts).toEqual([]);
  expect(ctx.callArgCounts).toEqual([]);
  expect(ctx.argKinds.length).toBe(0);
  expect(ctx.argVals.length).toBe(0);
});

test("codegen byte storage rejects other typed-array element types", () => {
  const bytes = new Bytes(4);
  for (const buffer of [new Int8Array(4), new Uint8ClampedArray(4)] as unknown as Uint8Array[]) {
    bytes.buffer = buffer;
    expect(isBytesStorage(bytes)).toBe(false);
  }
});
