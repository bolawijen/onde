import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { isBytes } from "../../node_modules/bytes/identity";

test("Bytes wraps an existing Uint8Array without copying", () => {
  const buffer = Uint8Array.of(65, 66, 0, 0);
  const bytes = new Bytes(buffer, 2);

  buffer[0] = 90;
  expect(bytes.buffer).toBe(buffer);
  expect(bytes.length).toBe(2);
  expect(bytes.getUint8(0)).toBe(90);
});

test("Bytes wrapper rejects logical lengths outside the backing buffer", () => {
  const buffer = new Uint8Array(4);

  for (const length of [-1, 5, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
    expect(() => new Bytes(buffer, length)).toThrow(RangeError);
  expect(() => new Bytes(4, 2)).toThrow(TypeError);
});

test("Bytes wrapper rejects explicitly supplied non-numeric lengths", () => {
  const buffer = new Uint8Array(4);
  const hostile = { [Symbol.toPrimitive]() { throw new Error("unexpected coercion"); } };

  expect(() => new Bytes(buffer, null as unknown as number)).toThrow(RangeError);
  expect(() => new Bytes(buffer, Symbol("invalid") as unknown as number)).toThrow(RangeError);
  expect(() => new Bytes(buffer, hostile as unknown as number)).toThrow(RangeError);
  expect(new Bytes(buffer).length).toBe(4);
});

test("Bytes constructor rejects invalid numeric capacities", () => {
  for (const capacity of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])
    expect(() => new Bytes(capacity)).toThrow(RangeError);

  expect(new Bytes(0).buffer.length).toBe(0);
  expect(new Bytes(4).buffer.length).toBe(4);
});

test("Bytes wrapper accepts zero and full logical lengths and remains growable", () => {
  expect(new Bytes().length).toBe(0);

  const emptyBuffer = new Uint8Array(0);
  const empty = new Bytes(emptyBuffer, 0);
  empty.push(7);
  expect(empty.getUint8(0)).toBe(7);
  expect(empty.length).toBe(1);

  const fullBuffer = Uint8Array.of(1, 2, 3);
  const full = new Bytes(fullBuffer);
  expect(full.length).toBe(3);
  full.push(4);
  expect(Array.from(full.buffer.subarray(0, full.length))).toEqual([1, 2, 3, 4]);
});

test("Bytes wrapper rejects non-Uint8Array backing storage", () => {
  for (const storage of [[], { 0: 1, length: 1 }, new DataView(new ArrayBuffer(1))])
    expect(() => new Bytes(storage as unknown as Uint8Array)).toThrow(TypeError);
});

test("Bytes.push preflights every argument before mutating", () => {
  const bytes = new Bytes();
  bytes.push(1, [2, 3]);
  const before = bytes.buffer;

  expect(() => bytes.push(4, {} as number[])).toThrow(TypeError);
  expect(bytes.length).toBe(3);
  expect(bytes.buffer).toBe(before);
  expect(Array.from(bytes.buffer.subarray(0, bytes.length))).toEqual([1, 2, 3]);
});

test("Bytes.push reserves capacity once for a mixed append", () => {
  const bytes = new Bytes();
  bytes.push(1, [2, 3], Uint8Array.of(4, 5), 6);

  expect(bytes.length).toBe(6);
  expect(Array.from(bytes.buffer.subarray(0, bytes.length))).toEqual([1, 2, 3, 4, 5, 6]);
});

test("Bytes growth doubles existing capacity for large buffers", () => {
  const bytes = new Bytes(2048);
  bytes.push(new Array(2049).fill(7));

  expect(bytes.length).toBe(2049);
  expect(bytes.buffer.length).toBe(4096);
  expect(bytes.getUint8(2048)).toBe(7);
});

test("Bytes.push converts every array payload before mutating", () => {
  const bytes = new Bytes();
  bytes.push(1, 2);
  const before = bytes.buffer;
  const hostile = [3, 4];
  Object.defineProperty(hostile, 1, {
    get() { throw new Error("hostile array getter"); },
  });

  expect(() => bytes.push(5, hostile)).toThrow("hostile array getter");
  expect(bytes.length).toBe(2);
  expect(bytes.buffer).toBe(before);
  expect(Array.from(bytes.buffer.subarray(0, bytes.length))).toEqual([1, 2]);

  expect(() => bytes.push(6, [7, Symbol("invalid") as unknown as number])).toThrow(TypeError);
  expect(bytes.length).toBe(2);
  expect(bytes.buffer).toBe(before);
});

test("Bytes.push rejects unsafe logical length arithmetic before mutation", () => {
  const bytes = new Bytes();
  bytes.length = Number.NaN;

  expect(() => bytes.push(1)).toThrow(RangeError);
  expect(Number.isNaN(bytes.length)).toBe(true);
  expect(bytes.buffer.length).toBe(0);
});

test("Bytes uint64 roundtrips the full unsigned range", () => {
  const bytes = new Bytes();
  bytes.setUint64(0xffffffffffffffffn);
  expect(bytes.length).toBe(8);
  expect(bytes.getUint64(0)).toBe(0xffffffffffffffffn);
});

test("Bytes.setUint64 rejects values outside the unsigned range", () => {
  const bytes = new Bytes();
  expect(() => bytes.setUint64(0x10000000000000000n)).toThrow(RangeError);
  expect(bytes.length).toBe(0);
});

test("Bytes.setUint64 rejects non-bigint values before growing", () => {
  const hostile = { toString: () => { throw new Error("unexpected coercion"); } };
  for (const value of [1, "1", null, undefined, Symbol("invalid"), hostile] as unknown[]) {
    const bytes = new Bytes();
    expect(() => bytes.setUint64(value as bigint)).toThrow(RangeError);
    expect(bytes.length).toBe(0);
    expect(bytes.buffer.length).toBe(0);
  }
});

test("Bytes integer writers reject hostile invalid values without coercion", () => {
  const hostile = { toString: () => { throw new Error("unexpected coercion"); } };
  const invalid = [Symbol("invalid"), hostile] as unknown[];
  const writers = [
    (bytes: Bytes, value: unknown) => bytes.setUint8(value as number),
    (bytes: Bytes, value: unknown) => bytes.setUint32(value as number),
  ];

  for (const write of writers) {
    for (const value of invalid) {
      const bytes = new Bytes();
      expect(() => write(bytes, value)).toThrow(RangeError);
      expect(bytes.length).toBe(0);
      expect(bytes.buffer.length).toBe(0);
    }
  }
});

test("Bytes integer writers reject unsafe logical lengths before mutation", () => {
  const writers = [
    (bytes: Bytes) => bytes.setUint8(1),
    (bytes: Bytes) => bytes.setUint32(1),
    (bytes: Bytes) => bytes.setUint64(1n),
  ];

  for (const write of writers) {
    const bytes = new Bytes();
    bytes.length = Number.NaN;
    expect(() => write(bytes)).toThrow(RangeError);
    expect(Number.isNaN(bytes.length)).toBe(true);
    expect(bytes.buffer.length).toBe(0);
  }
});

test("Bytes growth rejects corrupted backing storage before mutation", () => {
  const writers = [
    (bytes: Bytes) => bytes.push(1),
    (bytes: Bytes) => bytes.setUint8(1),
    (bytes: Bytes) => bytes.setUint32(1),
    (bytes: Bytes) => bytes.setUint64(1n),
  ];

  for (const write of writers) {
    const bytes = new Bytes(Uint8Array.of(1, 2), 1);
    bytes.buffer = [1, 2] as unknown as Uint8Array;
    expect(() => write(bytes)).toThrow(RangeError);
    expect(bytes.length).toBe(1);
  }
});

test("Bytes integer readers reject corrupted backing storage", () => {
  const readers = [
    (bytes: Bytes) => bytes.getUint8(0),
    (bytes: Bytes) => bytes.getUint32(0),
    (bytes: Bytes) => bytes.getUint64(0),
  ];

  for (const read of readers) {
    const bytes = new Bytes(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
    bytes.buffer = [1, 2, 3, 4, 5, 6, 7, 8] as unknown as Uint8Array;
    expect(() => read(bytes)).toThrow(RangeError);
  }
});

test("Bytes integer readers reject offsets outside the logical buffer", () => {
  const bytes = new Bytes(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8), 4);

  expect(bytes.getUint8(3)).toBe(4);
  expect(bytes.getUint32(0)).toBe(0x04030201);
  for (const offset of [-1, 0.5, Number.NaN, 4, 5])
    expect(() => bytes.getUint8(offset)).toThrow(RangeError);
  expect(() => bytes.getUint32(1)).toThrow(RangeError);
  expect(() => bytes.getUint64(0)).toThrow(RangeError);
});

test("Bytes identity validates its storage layout", () => {
  const bytes = new Bytes(Uint8Array.of(1, 2), 2);
  expect(isBytes(bytes)).toBe(true);

  bytes.buffer = [1, 2] as unknown as Uint8Array;
  expect(isBytes(bytes)).toBe(false);
});
