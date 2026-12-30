import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { isByteBuffer, isBytes } from "../../node_modules/bytes/identity";

test("byte storage rejects objects that imitate typed-array shape", () => {
  const fake = { 0: 7, 1: 8, length: 2, byteLength: 2 };
  expect(isByteBuffer(fake)).toBe(false);
  expect(() => new Bytes(fake as unknown as Uint8Array)).toThrow(TypeError);
});

test("byte storage accepts Uint8Array subclasses but rejects other element types", () => {
  class CustomBuffer extends Uint8Array {}
  expect(isByteBuffer(new CustomBuffer(2))).toBe(true);
  expect(isByteBuffer(new Int8Array(2))).toBe(false);
  expect(isByteBuffer(new Uint8ClampedArray(2))).toBe(false);
});

test("Bytes reads and writes reject shape-compatible corrupted backing", () => {
  const bytes = new Bytes(Uint8Array.of(1, 2), 2);
  bytes.buffer = { 0: 1, 1: 2, length: 2, byteLength: 2 } as unknown as Uint8Array;

  expect(isBytes(bytes)).toBe(false);
  expect(() => bytes.getUint8(0)).toThrow("invalid backing storage");
  expect(() => bytes.push(3)).toThrow("invalid backing storage");
  expect(bytes.length).toBe(2);
});

test("Bytes.push rejects shape-compatible typed-array payloads before mutation", () => {
  const bytes = new Bytes();
  const fake = { 0: 1, 1: 2, length: 2, byteLength: 2 };

  expect(() => bytes.push(fake as unknown as Uint8Array)).toThrow(TypeError);
  expect(bytes.length).toBe(0);
  expect(bytes.buffer.length).toBe(0);
});

test("Bytes.push rejects typed arrays with incompatible element types", () => {
  const bytes = new Bytes();
  expect(() => bytes.push(new Int8Array(2))).toThrow(TypeError);
  expect(() => bytes.push(new Uint8ClampedArray(2))).toThrow(TypeError);
  expect(bytes.length).toBe(0);
});
