import { expect, test } from "bun:test";
import createContext from "../../node_modules/codegen/context";
import { Bytes } from "../../node_modules/bytes";
import {
  ARG_ARRAY, ARG_ARGV_INDEX, ARG_BYTE_BUFFER, ARG_CSTRING_REGISTER, ARG_FLOAT_REGISTER, ARG_TYPED_BUFFER, ARG_LIST, ARG_NUMBER, ARG_OBJECT, ARG_REGISTER, ARG_STRING,
  readArgNumber, readArgValue, readU32, writeU32, writeArg, writeArgList,
} from "../../node_modules/codegen/args";
import { isArray } from "../../node_modules/global/Array";
import { writeIntern, readIntern } from "../../node_modules/codegen/name";
import { registerBuffer, resetTables } from "../../node_modules/codegen/tables";
import { createParseContext } from "../../node_modules/parser/parse";

test("Array.isArray emits true only for known array arguments", () => {
  const ctx = createTestContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  expect(isArray(args, ctx)).toBe(0);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
    .toEqual([0xb8, 1, 0, 0, 0]);

  const arrayCtx = createTestContext();
  const arrayCall = writeArgList(1, arrayCtx);
  arrayCtx.currentParseContext!.arrayVars[3] = 1;
  arrayCtx.currentParseContext!.bufferSizes[3] = 8;
  arrayCtx.currentParseContext!.bufferLengths[3] = 2;
  writeArg(arrayCall, 0, ARG_ARRAY, 3, arrayCtx);
  isArray(arrayCall, arrayCtx);
  expect(Array.from({ length: 5 }, (_, i) => arrayCtx.instructs.getUint8(i)))
    .toEqual([0xb8, 1, 0, 0, 0]);
});

test("Array.isArray emits false for known non-array arguments and no arguments", () => {
  const cases = [
    { kind: ARG_NUMBER, value: 42 },
    { kind: ARG_ARGV_INDEX, value: 2 },
    { kind: ARG_CSTRING_REGISTER, value: 3 },
    { kind: ARG_FLOAT_REGISTER, value: 5 },
    { kind: ARG_STRING, value: "text" },
    { kind: ARG_BYTE_BUFFER, value: 1 },
    { kind: ARG_TYPED_BUFFER, value: 1 },
    { kind: ARG_OBJECT, value: 2 },
  ];
  for (const item of cases) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    const value = item.kind === ARG_STRING ? writeIntern(item.value, ctx) : item.value;
    if (item.kind === ARG_BYTE_BUFFER || item.kind === ARG_TYPED_BUFFER) {
      ctx.currentParseContext!.bufferSizes[value] = item.kind === ARG_TYPED_BUFFER ? 2 : 1;
      ctx.currentParseContext!.bufferLengths[value] = 1;
    }
    writeArg(args, 0, item.kind, value, ctx);
    isArray(args, ctx);
    expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
      .toEqual([0xb8, 0, 0, 0, 0]);
  }

  const ctx = createTestContext();
  const args = writeArgList(0, ctx);
  isArray(args, ctx);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
    .toEqual([0xb8, 0, 0, 0, 0]);
});

test("argument writer rejects array metadata with a non-array element size", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.currentParseContext!.arrayVars[3] = 1;
  ctx.currentParseContext!.bufferSizes[3] = 4;
  ctx.currentParseContext!.bufferLengths[3] = 2;
  expect(() => writeArg(args, 0, ARG_ARRAY, 3, ctx)).toThrow("array argument id out of range");
});

test("argument writer rejects an unregistered array identity", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  expect(() => writeArg(args, 0, ARG_ARRAY, 3, ctx)).toThrow("array argument id out of range");
});

test("Array.isArray rejects corrupted array literal metadata", () => {
  const ctx = createTestContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  ctx.callArgCounts[child] = -1;
  expect(() => isArray(args, ctx)).toThrow("invalid array literal");
  expect(ctx.instructs.length).toBe(0);
});

test("argument writer rejects negative or fractional array lengths", () => {
  for (const length of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    ctx.currentParseContext!.arrayVars[3] = 1;
    ctx.currentParseContext!.bufferSizes[3] = 8;
    ctx.currentParseContext!.bufferLengths[3] = length;
    expect(() => writeArg(args, 0, ARG_ARRAY, 3, ctx)).toThrow("array argument id out of range");
  }
});

test("Array.isArray rejects stale array storage metadata", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.currentParseContext!.arrayVars[3] = 1;
  ctx.currentParseContext!.bufferSizes[3] = 8;
  ctx.currentParseContext!.bufferLengths[3] = 2;
  writeArg(args, 0, ARG_ARRAY, 3, ctx);
  ctx.currentParseContext!.arrayVars[3] = 0;
  expect(() => isArray(args, ctx)).toThrow("invalid array storage");
});

test("Array.isArray rejects array storage after its length metadata is cleared", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.currentParseContext!.arrayVars[3] = 1;
  ctx.currentParseContext!.bufferSizes[3] = 8;
  ctx.currentParseContext!.bufferLengths[3] = 2;
  writeArg(args, 0, ARG_ARRAY, 3, ctx);
  ctx.currentParseContext!.bufferLengths[3] = undefined;
  expect(() => isArray(args, ctx)).toThrow("invalid array storage");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects corrupted non-safe array lengths before emitting code", () => {
  for (const length of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    ctx.currentParseContext!.arrayVars[3] = 1;
    ctx.currentParseContext!.bufferSizes[3] = 8;
    ctx.currentParseContext!.bufferLengths[3] = 2;
    writeArg(args, 0, ARG_ARRAY, 3, ctx);
    ctx.currentParseContext!.bufferLengths[3] = length;

    expect(() => isArray(args, ctx)).toThrow("invalid array storage");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects an invalid argument-list id", () => {
  const ctx = createTestContext();
  expect(() => isArray(99, ctx)).toThrow("received an invalid argument list");
});

test("Array.isArray rejects corrupted argument-list offsets before emitting code", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.callArgStarts[args] = Number.NaN;

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects argument lists extending past available slots", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.callArgCounts[args] = 2;

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects an unsupported argument kind", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  expect(() => isArray(args, ctx)).toThrow("cannot classify an unsupported argument");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray emits a runtime SoA registry lookup for an unclassified pointer", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_REGISTER, 3, ctx);
  expect(isArray(args, ctx)).toBe(0);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(5);
});


test("buffer registration and table reset clear stale array identity", () => {
  const ctx = createTestContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  const id = writeIntern("values", ctx);
  ctx.currentParseContext!.arrayVars[id] = 1;
  registerBuffer("values", 8, false, 2, ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBe(0);

  ctx.currentParseContext!.arrayVars[id] = 1;
  resetTables(ctx);
  expect(ctx.currentParseContext!.arrayVars[id]).toBeUndefined();
  expect(readIntern("values", ctx)).toBe(id);
});

test("Array.isArray classifies only the first argument", () => {
  const ctx = createTestContext();
  const args = writeArgList(2, ctx);
  writeArg(args, 0, ARG_NUMBER, 7, ctx);
  writeArg(args, 1, ARG_REGISTER, 3, ctx);

  isArray(args, ctx);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
    .toEqual([0xb8, 0, 0, 0, 0]);
});

test("Array.isArray accepts a valid zero-length array", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.currentParseContext!.arrayVars[3] = 1;
  ctx.currentParseContext!.bufferSizes[3] = 8;
  ctx.currentParseContext!.bufferLengths[3] = 0;

  writeArg(args, 0, ARG_ARRAY, 3, ctx);
  isArray(args, ctx);

  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
    .toEqual([0xb8, 1, 0, 0, 0]);
});

test("Array.isArray rejects array literals with corrupted child offsets", () => {
  const ctx = createTestContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  ctx.callArgStarts[child] = Number.NaN;

  expect(() => isArray(args, ctx)).toThrow("invalid array literal");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects array literals whose child list exceeds available slots", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  const child = writeArgList(0, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  ctx.callArgCounts[child] = 1;

  expect(() => isArray(args, ctx)).toThrow("invalid array literal");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects array literals with child offsets beyond argument storage", () => {
  const ctx = createTestContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  ctx.callArgStarts[child] = ctx.argKinds.length + 1;

  expect(() => isArray(args, ctx)).toThrow("invalid array literal");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects negative and fractional array literal child offsets", () => {
  for (const start of [-1, 0.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const ctx = createTestContext();
    const child = writeArgList(0, ctx);
    const args = writeArgList(1, ctx);
    writeArg(args, 0, ARG_LIST, child, ctx);
    ctx.callArgStarts[child] = start;

    expect(() => isArray(args, ctx)).toThrow("invalid array literal");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects non-safe child argument counts", () => {
  for (const count of [0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const ctx = createTestContext();
    const child = writeArgList(0, ctx);
    const args = writeArgList(1, ctx);
    writeArg(args, 0, ARG_LIST, child, ctx);
    ctx.callArgCounts[child] = count;

    expect(() => isArray(args, ctx)).toThrow("invalid array literal");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects array literals with an invalid child list id", () => {
  const ctx = createTestContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  const offset = ctx.callArgStarts[args] * 4;
  ctx.argVals.buffer[offset] = 0xff;
  ctx.argVals.buffer[offset + 1] = 0xff;
  ctx.argVals.buffer[offset + 2] = 0xff;
  ctx.argVals.buffer[offset + 3] = 0xff;
  ctx.callArgStarts[child] = -1;

  expect(() => isArray(args, ctx)).toThrow("invalid array literal");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects array literals with missing child count metadata", () => {
  const ctx = createTestContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  ctx.callArgCounts[child] = undefined as unknown as number;

  expect(() => isArray(args, ctx)).toThrow("invalid array literal");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects invalid logical argument storage lengths", () => {
  for (const storage of ["kinds", "values"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    writeArg(args, 0, ARG_NUMBER, 7, ctx);
    if (storage === "kinds") ctx.argKinds.length = Number.NaN;
    else ctx.argVals.length = Number.NaN;

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects argument lists with truncated payload storage", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.argVals = new Bytes(0);

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects argument lists with truncated kind storage", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.argKinds = new Bytes(0);

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects argument storage that is not a Bytes instance", () => {
  for (const storage of ["kinds", "values"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    const bytes = storage === "kinds" ? ctx.argKinds : ctx.argVals;
    const fakeBytes = {
      length: bytes.length,
      buffer: bytes.buffer,
      getUint8: (index: number) => bytes.getUint8(index),
    };
    if (storage === "kinds") ctx.argKinds = fakeBytes as unknown as Bytes;
    else ctx.argVals = fakeBytes as unknown as Bytes;

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects non-byte-array argument backing storage", () => {
  for (const storage of ["kinds", "values"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    if (storage === "kinds")
      ctx.argKinds.buffer = Array.from(ctx.argKinds.buffer) as unknown as Uint8Array;
    else
      ctx.argVals.buffer = Array.from(ctx.argVals.buffer) as unknown as Uint8Array;

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects argument lists with truncated backing capacity", () => {
  for (const storage of ["kinds", "values"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    if (storage === "kinds") ctx.argKinds.buffer = new Uint8Array(0);
    else ctx.argVals.buffer = new Uint8Array(0);

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects backing capacity one byte short of argument storage", () => {
  for (const storage of ["kinds", "values"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    if (storage === "kinds")
      ctx.argKinds.buffer = new Uint8Array(ctx.argKinds.length - 1);
    else
      ctx.argVals.buffer = new Uint8Array(ctx.argVals.length - 1);

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects argument lists with missing count metadata", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.callArgCounts[args] = undefined as unknown as number;

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects argument lists with missing start metadata", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.callArgStarts[args] = undefined as unknown as number;

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects argument-list offsets beyond available slots", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.callArgStarts[args] = ctx.argKinds.length + 1;

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects safe offsets whose end overflows safe integer range", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.callArgStarts[args] = Number.MAX_SAFE_INTEGER;
  ctx.callArgCounts[args] = 1;

  expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
  expect(ctx.instructs.length).toBe(0);
});

test("Array.isArray rejects truncated argument-list metadata tables", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    if (table === "starts") ctx.callArgStarts.length = 0;
    else ctx.callArgCounts.length = 0;

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});

test("Array.isArray rejects array literals with truncated child metadata tables", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    const child = writeArgList(0, ctx);
    const args = writeArgList(1, ctx);
    writeArg(args, 0, ARG_LIST, child, ctx);
    if (table === "starts") ctx.callArgStarts[child] = Number.NaN;
    else ctx.callArgCounts[child] = Number.NaN;

    expect(() => isArray(args, ctx)).toThrow("invalid array literal");
    expect(ctx.instructs.length).toBe(0);
  }
});


test("numeric argument writes reject unwritable slots before changing argument metadata", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.argNumbers = Object.freeze([]) as unknown as number[];
  const kindsBefore = Array.from(ctx.argKinds.buffer);
  const valuesBefore = Array.from(ctx.argVals.buffer);

  expect(() => writeArg(args, 0, ARG_NUMBER, 42, ctx))
    .toThrow("invalid argument-number storage");
  expect(Array.from(ctx.argKinds.buffer)).toEqual(kindsBefore);
  expect(Array.from(ctx.argVals.buffer)).toEqual(valuesBefore);
  expect(ctx.argNumbers).toEqual([]);
});

test("numeric argument writes reject inherited numeric setters before mutation", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  let setterCalls = 0;
  const prototype = Object.create(Array.prototype);
  Object.defineProperty(prototype, "0", {
    configurable: true,
    set() { setterCalls++; },
  });
  Object.setPrototypeOf(ctx.argNumbers, prototype);
  const kindsBefore = Array.from(ctx.argKinds.buffer);
  const valuesBefore = Array.from(ctx.argVals.buffer);

  expect(() => writeArg(args, 0, ARG_NUMBER, 42, ctx))
    .toThrow("invalid argument-number storage");
  expect(setterCalls).toBe(0);
  expect(Array.from(ctx.argKinds.buffer)).toEqual(kindsBefore);
  expect(Array.from(ctx.argVals.buffer)).toEqual(valuesBefore);
  expect(Object.hasOwn(ctx.argNumbers, 0)).toBe(false);
});

test("numeric argument writes reject a non-writable array length before mutation", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  ctx.argNumbers = [] as number[];
  Object.defineProperty(ctx.argNumbers, "length", { writable: false });
  const kindsBefore = Array.from(ctx.argKinds.buffer);
  const valuesBefore = Array.from(ctx.argVals.buffer);

  expect(() => writeArg(args, 0, ARG_NUMBER, 42, ctx))
    .toThrow("invalid argument-number storage");
  expect(Array.from(ctx.argKinds.buffer)).toEqual(kindsBefore);
  expect(Array.from(ctx.argVals.buffer)).toEqual(valuesBefore);
  expect(ctx.argNumbers).toEqual([]);
});

test("numeric argument storage must be an array before writes or reads", () => {
  const ctx = createTestContext();
  const args = writeArgList(1, ctx);
  const originalKinds = Array.from(ctx.argKinds.buffer);
  const originalValues = Array.from(ctx.argVals.buffer);
  ctx.argNumbers = Object.assign({ 0: 7 }, { length: 1 }) as unknown as number[];

  expect(() => writeArg(args, 0, ARG_NUMBER, 42, ctx))
    .toThrow("invalid argument-number storage");
  expect(ctx.argKinds.buffer).toEqual(new Uint8Array(originalKinds));
  expect(ctx.argVals.buffer).toEqual(new Uint8Array(originalValues));

  ctx.argKinds.buffer[0] = ARG_NUMBER;
  expect(readArgNumber(args, 0, ctx)).toBeUndefined();
  expect(readArgValue(args, 0, ctx)).toBeUndefined();
});

test("u32 access rejects storage that is not a Bytes instance", () => {
  const backing = new Bytes(4);
  backing.setUint32(0x12345678);
  const fakeBytes = {
    length: backing.length,
    buffer: backing.buffer,
    getUint8: (offset: number) => backing.getUint8(offset),
    push: (...values: number[]) => backing.push(...values),
  };

  expect(readU32(fakeBytes as unknown as Bytes, 0)).toBeUndefined();
  expect(() => writeU32(fakeBytes as unknown as Bytes, 0, 0xabcdef01))
    .toThrow("u32 write requires Bytes storage");
  expect(Array.from(backing.buffer)).toEqual([0x78, 0x56, 0x34, 0x12]);
});

test("u32 access rejects an unsafe exclusive end offset", () => {
  const bytes = new Bytes(4);
  bytes.push(0, 0, 0, 0);
  const index = Math.floor((Number.MAX_SAFE_INTEGER - 3) / 4);

  expect(readU32(bytes, index)).toBeUndefined();
  expect(() => writeU32(bytes, index, 0x12345678))
    .toThrow("u32 offset out of range");
  expect(bytes.length).toBe(4);
});

test("readU32 rejects truncated backing capacity", () => {
  const bytes = new Bytes(4);
  bytes.setUint32(0, 0x12345678, true);
  bytes.buffer = new Uint8Array(3);

  expect(readU32(bytes, 0)).toBeUndefined();
});

test("writeU32 rejects truncated backing capacity without changing logical length", () => {
  const bytes = new Bytes(4);
  bytes.setUint32(0, 0x12345678, true);
  bytes.buffer = new Uint8Array(3);

  expect(() => writeU32(bytes, 0, 0xabcdef01)).toThrow("truncated backing storage");
  expect(bytes.length).toBe(4);
});

test("u32 access rejects invalid logical buffer lengths", () => {
  const readBytes = new Bytes(4);
  readBytes.setUint32(0, 0x12345678, true);
  readBytes.length = Number.NaN;
  expect(readU32(readBytes, 0)).toBeUndefined();

  const writeBytes = new Bytes(4);
  writeBytes.length = Number.NaN;
  expect(() => writeU32(writeBytes, 0, 0xabcdef01)).toThrow("invalid logical length");
  expect(writeBytes.buffer[0]).toBe(0);
});

test("u32 access rejects non-byte-array backing storage", () => {
  const readBytes = new Bytes(4);
  readBytes.setUint32(0x12345678);
  readBytes.buffer = [0x78, 0x56, 0x34, 0x12] as unknown as Uint8Array;
  expect(readU32(readBytes, 0)).toBeUndefined();

  const writeBytes = new Bytes(4);
  writeBytes.setUint32(0x12345678);
  writeBytes.buffer = [0, 0, 0, 0] as unknown as Uint8Array;
  expect(() => writeU32(writeBytes, 0, 0xabcdef01)).toThrow("invalid backing storage");
  expect(writeBytes.length).toBe(4);
});

test("Array.isArray rejects inherited argument-list metadata slots", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    const prototype = Object.create(Array.prototype);
    Object.defineProperty(prototype, args, {
      configurable: true,
      value: table === "starts" ? 0 : 1,
    });
    if (table === "starts") {
      delete ctx.callArgStarts[args];
      Object.setPrototypeOf(ctx.callArgStarts, prototype);
    } else {
      delete ctx.callArgCounts[args];
      Object.setPrototypeOf(ctx.callArgCounts, prototype);
    }

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});


test("Array.isArray rejects non-array argument metadata storage", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    if (table === "starts")
      ctx.callArgStarts = Object.assign({ length: 1 }, { 0: 0 }) as unknown as number[];
    else
      ctx.callArgCounts = Object.assign({ length: 1 }, { 0: 1 }) as unknown as number[];

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});


test("argument-list writer rejects unsafe capacity arithmetic before mutation", () => {
  const ctx = createTestContext();

  expect(() => writeArgList(Number.MAX_SAFE_INTEGER, ctx))
    .toThrow("argument-list capacity out of range");
  expect(ctx.callArgStarts).toEqual([]);
  expect(ctx.callArgCounts).toEqual([]);
  expect(ctx.argKinds.length).toBe(0);
  expect(ctx.argVals.length).toBe(0);
});

test("argument-list writer rejects invalid metadata tables before mutation", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    if (table === "starts")
      ctx.callArgStarts = Object.assign({ length: 0 }, {}) as unknown as number[];
    else
      ctx.callArgCounts = Object.assign({ length: 0 }, {}) as unknown as number[];

    expect(() => writeArgList(1, ctx)).toThrow("invalid argument-list metadata storage");
    expect(ctx.argKinds.length).toBe(0);
    expect(ctx.argVals.length).toBe(0);
  }

  const ctx = createTestContext();
  ctx.callArgStarts.push(0);
  expect(() => writeArgList(1, ctx)).toThrow("invalid argument-list metadata storage");
  expect(ctx.callArgStarts).toEqual([0]);
  expect(ctx.callArgCounts).toEqual([]);
  expect(ctx.argKinds.length).toBe(0);
  expect(ctx.argVals.length).toBe(0);
});


test("argument-list writer rejects inherited metadata setters before mutation", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    let setterCalls = 0;
    const prototype = Object.create(Array.prototype);
    Object.defineProperty(prototype, "0", {
      configurable: true,
      set() { setterCalls++; },
    });
    if (table === "starts") Object.setPrototypeOf(ctx.callArgStarts, prototype);
    else Object.setPrototypeOf(ctx.callArgCounts, prototype);

    expect(() => writeArgList(1, ctx)).toThrow("invalid argument-list metadata storage");
    expect(setterCalls).toBe(0);
    expect(ctx.callArgStarts).toEqual([]);
    expect(ctx.callArgCounts).toEqual([]);
    expect(ctx.argKinds.length).toBe(0);
    expect(ctx.argVals.length).toBe(0);
  }
});


test("argument-list writer validates byte storage before changing metadata", () => {
  for (const storage of ["kinds", "values"] as const) {
    const ctx = createTestContext();
    if (storage === "kinds") ctx.argKinds.buffer = [] as unknown as Uint8Array;
    else ctx.argVals.buffer = [] as unknown as Uint8Array;

    expect(() => writeArgList(1, ctx)).toThrow("invalid argument-list byte storage");
    expect(ctx.callArgStarts).toEqual([]);
    expect(ctx.callArgCounts).toEqual([]);
    expect(ctx.argKinds.length).toBe(0);
    expect(ctx.argVals.length).toBe(0);
  }
});


test("Array.isArray rejects mismatched argument-list metadata table lengths", () => {
  for (const table of ["starts", "counts"] as const) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    if (table === "starts") ctx.callArgStarts.push(0);
    else ctx.callArgCounts.push(0);

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});


test("argument-list writer rejects misaligned payload storage before mutation", () => {
  const ctx = createTestContext();
  ctx.argVals.length = 3;

  expect(() => writeArgList(1, ctx))
    .toThrow("argument-list byte storage is misaligned");
  expect(ctx.callArgStarts).toEqual([]);
  expect(ctx.callArgCounts).toEqual([]);
  expect(ctx.argKinds.length).toBe(0);
  expect(ctx.argVals.length).toBe(3);
});


test("Array.isArray rejects globally misaligned argument payload storage", () => {
  for (const extraBytes of [1, 4]) {
    const ctx = createTestContext();
    const args = writeArgList(1, ctx);
    ctx.argVals.push(...Array.from({ length: extraBytes }, () => 0));

    expect(() => isArray(args, ctx)).toThrow("received an invalid argument list");
    expect(ctx.instructs.length).toBe(0);
  }
});


test("argument-list writer bypasses overridden byte-storage push methods", () => {
  const ctx = createTestContext();
  ctx.argKinds.push = () => { throw new Error("overridden kinds push"); };
  ctx.argVals.push = () => { throw new Error("overridden values push"); };

  expect(() => writeArgList(1, ctx)).not.toThrow();
  expect(ctx.callArgStarts).toEqual([0]);
  expect(ctx.callArgCounts).toEqual([1]);
  expect(ctx.argKinds.length).toBe(1);
  expect(ctx.argKinds.getUint8(0)).toBe(0);
  expect(ctx.argVals.length).toBe(4);
  expect(readArgValue(0, 0, ctx)).toBeUndefined();
});


test("argument-list writer bypasses overridden byte-storage growth methods", () => {
  const ctx = createTestContext();
  const rejectGrowth = () => { throw new Error("overridden grow"); };
  (ctx.argKinds as unknown as { grow: () => void }).grow = rejectGrowth;
  (ctx.argVals as unknown as { grow: () => void }).grow = rejectGrowth;

  expect(() => writeArgList(1, ctx)).not.toThrow();
  expect(ctx.argKinds.length).toBe(1);
  expect(ctx.argVals.length).toBe(4);
  expect(readArgValue(0, 0, ctx)).toBeUndefined();
});

test("Bytes.writeUtf8 bypasses overridden append methods", () => {
  const bytes = new Bytes();
  bytes.push = () => { throw new Error("overridden push"); };

  expect(bytes.writeUtf8("onde")).toBe(4);
  expect(Array.from(bytes.buffer.subarray(0, bytes.length)))
    .toEqual(Array.from(new TextEncoder().encode("onde")));
});

function createTestContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}
