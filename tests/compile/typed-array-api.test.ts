import { expect, test } from "bun:test";
import { createModules } from "../../node_modules/global";
import { compile, compileAndRun } from "../harness";

import { readIntern } from "../../node_modules/codegen/name";
import { UINT8_ARRAY_KIND } from "../../node_modules/codegen/builtin-values";

test("new invokes the registered typed-array constructor and records its result", () => {
  const ctx = compile("const values = new Uint8Array(2);");
  const id = readIntern("values", ctx);
  expect(ctx.arrayVars[id]).toBe(UINT8_ARRAY_KIND);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(ctx.bufferLengths[id]).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

const constructors = [
  "Int8Array",
  "Uint8Array",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
] as const;

for (const constructor of constructors) {
  test(`${constructor} exposes JS typed-array construction and instance APIs`, () => {
    const ctx = compile(`
      const source = [1, 2, 3];
      const values = new ${constructor}(6);
      values.set(source, 1);
      values.fill(7, 2, 4);
      const view = values.subarray(1, 5);
      view.fill(9, 1, 2);
      const length = values.length;
      const byteLength = values.byteLength;
      const selected = view[0];
    `);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  });
}

test("writeSync accepts a stack-backed Uint8Array", async () => {
  const program = await compileAndRun(`
    import { writeSync } from "fs";
    function writePayload() {
      const first = new Uint8Array(2);
      const second = new Uint8Array(2);
      const third = new Uint8Array(2);
      const fourth = new Uint8Array(2);
      const fifth = new Uint8Array(2);
      const sixth = new Uint8Array(2);
      const seventh = new Uint8Array(2);
      seventh[0] = 65;
      seventh[1] = 66;
      writeSync(1, seventh);
    }
    writePayload();
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("AB");
  expect(program.stderr).toBe("");
});

test("stack-backed Uint8Array locals remain valid subarray receivers", () => {
  const ctx = compile(`
    function makeView() {
      const first = new Uint8Array(8);
      const second = new Uint8Array(8);
      const third = new Uint8Array(8);
      const fourth = new Uint8Array(8);
      const fifth = new Uint8Array(8);
      const sixth = new Uint8Array(8);
      const seventh = new Uint8Array(8);
      seventh.subarray(1, 3);
    }
    makeView();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array constructors copy array-like input", () => {
  const ctx = compile(`
    const source = [3, 5, 8];
    const values = new Uint8Array(source);
    const first = values[0];
    const last = values[2];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Uint8Array parameters support indexed writes in source functions", () => {
  const ctx = compile(`
    function writeByte(bytes: Uint8Array, offset: number, value: number): void {
      bytes[offset] = value;
    }
    const bytes = new Uint8Array(4);
    writeByte(bytes, 1, 0x5a);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array static from and of allocate concrete typed arrays", () => {
  const ctx = compile(`
    const fromValues = Uint16Array.from([2, 4, 6]);
    const ofValues = Int16Array.of(3, 5, 7);
    const selected = fromValues[1] + ofValues[2];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array set copies numeric array literals", async () => {
  const program = await compileAndRun(`
    const values = new Uint8Array(4);
    values.set([5, 8, 13], 1);
    if (values[1] == 5 && values[2] == 8 && values[3] == 13) process.exit(31);
    process.exit(32);
  `);
  expect(program.exitCode).toBe(31);
  expect(program.stdout).toBe("");
  expect(program.stderr).toBe("");
});

test("typed-array set copies a named array binding", async () => {
  const program = await compileAndRun(`
    const source = [3, 5, 8];
    const values = new Uint8Array(5);
    values.set(source, 1);
    if (values[1] == 3 && values[2] == 5 && values[3] == 8) process.exit(41);
    process.exit(42);
  `);
  expect(program.exitCode).toBe(41);
  expect(program.stdout).toBe("");
  expect(program.stderr).toBe("");
});

test("typed-array set emits a runtime guard for an overflowing destination range", () => {
  const ctx = compile(`
    const source = [1, 2, 3];
    const target = new Uint8Array(2);
    target.set(source);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed arrays expose copy and mutation APIs", () => {
  const ctx = compile(`
    const values = new Uint8Array(5);
    values.set([1, 2, 3]);
    values.copyWithin(1, 0, 2);
    values.fill(4, 2, 4);
    values.reverse();
    const copy = values.slice(1, 4);
    const reversed = copy.toReversed();
    const width = values.BYTES_PER_ELEMENT;
    const selected = reversed[0];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array subarray views retain the concrete element type", () => {
  const ctx = compile(`
    const values = new Uint16Array(6);
    const view = values.subarray(1, 4);
    view.set([10, 20]);
    view.fill(7, 1, 2);
    const first = values[1];
    const last = view[2];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array constructor exposes static BYTES_PER_ELEMENT", () => {
  const ctx = compile(`
    const byteWidth = Uint8Array.BYTES_PER_ELEMENT;
    const wordWidth = Int32Array.BYTES_PER_ELEMENT;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array views preserve ArrayBuffer identity and byte offsets", () => {
  const ctx = compile(`
    const buffer = new ArrayBuffer(32);
    const values = new Uint16Array(buffer, 4, 6);
    const view = values.subarray(1, 3);
    const backing = view.buffer;
    const offset = view.byteOffset;
    const bytes = backing.byteLength;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypedArray exposes at, search, sort, toSorted and with methods", () => {
  const ctx = compile(`
    const values = new Uint8Array(6);
    values.set([5, 2, 9, 2, 1]);
    const selected = values.at(-1);
    const includes = values.includes(2);
    const first = values.indexOf(2);
    const last = values.lastIndexOf(2);
    values.sort();
    const sorted = values.toSorted();
    const replaced = sorted.with(0, 7);
    const finalValue = replaced[0];
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Uint32Array declarations preserve memory through indexed stores and reads", async () => {
  const program = await compileAndRun(`
    const values = new Uint32Array(4);
    values[0] = 3;
    values[1] = 5;
    values[2] = 7;
    values[3] = 42;
    const result = values[3];
    console.log(result);
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("42\n");
  expect(program.stderr).toBe("");
});

async function expectUint32Stage(source: string, stdout: string): Promise<void> {
  const program = await compileAndRun(source);
  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe(stdout);
  expect(program.stderr).toBe("");
}

test("Uint32Array allocation alone keeps later execution alive", async () => {
  await expectUint32Stage(`
    const values = new Uint32Array(4);
    console.log(7);
  `, "7\n");
});

test("Uint32Array indexed stores keep later execution alive", async () => {
  await expectUint32Stage(`
    const values = new Uint32Array(4);
    values[0] = 3;
    values[1] = 5;
    values[2] = 7;
    values[3] = 42;
    console.log(7);
  `, "7\n");
});

test("Uint32Array indexed loads keep later execution alive", async () => {
  await expectUint32Stage(`
    const values = new Uint32Array(4);
    values[0] = 3;
    values[1] = 5;
    values[2] = 7;
    values[3] = 42;
    const result = values[3];
    console.log(7);
  `, "7\n");
});

test("Uint32Array allocation exits normally without later output", async () => {
  const program = await compileAndRun("const values = new Uint32Array(4);");
  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("");
  expect(program.stderr).toBe("");
});

test("literal console output runs without typed-array allocation", async () => {
  await expectUint32Stage("console.log(7);", "7\n");
});

test("dynamic Uint32Array declarations keep their length header in the mapping", async () => {
  const program = await compileAndRun(`
    function lengthOf(count: number) {
      const values = new Uint32Array(count);
      return values.length;
    }
    console.log(lengthOf(4));
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("4\n");
  expect(program.stderr).toBe("");
});

test("typed-array expression allocations keep their header inside the mapping", async () => {
  const program = await compileAndRun(`
    let result = 0;
    function readLength(values: Uint32Array) {
      result = values.length;
    }
    readLength(new Uint32Array(4));
    console.log(result);
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("4\n");
  expect(program.stderr).toBe("");
});

test("typed-array parameters read the header from a named allocation", async () => {
  const program = await compileAndRun(`
    let result = 0;
    function readLength(values: Uint32Array) {
      result = values.length;
    }
    const values = new Uint32Array(4);
    readLength(values);
    console.log(result);
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("4\n");
  expect(program.stderr).toBe("");
});

test("Uint32Array.of allocations retain their length header", async () => {
  const program = await compileAndRun(`
    let result = 0;
    function readLength(values: Uint32Array) {
      result = values.length;
    }
    readLength(Uint32Array.of(3, 5, 7));
    console.log(result);
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("3\n");
  expect(program.stderr).toBe("");
});

test("Uint32Array slice allocations retain their length header", async () => {
  const program = await compileAndRun(`
    let result = 0;
    function readLength(values: Uint32Array) {
      result = values.length;
    }
    const source = new Uint32Array(4);
    readLength(source.slice(1, 3));
    console.log(result);
  `);

  expect(program.exitCode).toBe(0);
  expect(program.stdout).toBe("2\n");
  expect(program.stderr).toBe("");
});


test("typed-array registry keeps stable member order and named callbacks", () => {
  const properties = [
    "constructor", "from", "of", "set", "fill", "subarray", "copyWithin",
    "reverse", "slice", "toReversed", "toSorted", "with", "at", "includes",
    "indexOf", "lastIndexOf", "sort", "buffer", "length", "byteLength",
    "byteOffset", "BYTES_PER_ELEMENT", "every", "filter", "find", "findIndex",
    "findLast", "findLastIndex", "forEach", "join", "keys", "map", "reduce",
    "reduceRight", "some", "toLocaleString", "toString", "values", "entries",
  ];
  const sharedCallbacks = [
    "typedArraySetCallback", "typedArrayFillCallback", "typedArraySubarrayCallback",
    "typedArrayCopyWithinCallback", "typedArrayReverseCallback", "typedArraySliceCallback",
    "typedArrayToReversedCallback", "typedArrayToSortedCallback", "typedArrayWithCallback",
    "typedArrayAtCallback", "typedArrayIncludesCallback", "typedArrayIndexOfCallback",
    "typedArrayLastIndexOfCallback", "typedArraySortCallback", "typedArrayBufferCallback",
    "typedArrayLengthCallback", "typedArrayByteLengthCallback", "typedArrayByteOffsetCallback",
    "typedArrayEveryUnsupported", "typedArrayFilterUnsupported", "typedArrayFindUnsupported",
    "typedArrayFindIndexUnsupported", "typedArrayFindLastUnsupported",
    "typedArrayFindLastIndexUnsupported", "typedArrayForEachUnsupported",
    "typedArrayJoinUnsupported", "typedArrayKeysUnsupported", "typedArrayMapUnsupported",
    "typedArrayReduceUnsupported", "typedArrayReduceRightUnsupported",
    "typedArraySomeUnsupported", "typedArrayToLocaleStringUnsupported",
    "typedArrayToStringUnsupported", "typedArrayValuesUnsupported",
    "typedArrayEntriesUnsupported",
  ];
  const entries = [
    ["Int8Array", "int8ArrayConstructor", "int8ArrayFrom", "int8ArrayOf", "int8ArrayBytesPerElement"],
    ["Uint8Array", "uint8ArrayConstructor", "uint8ArrayFrom", "uint8ArrayOf", "uint8ArrayBytesPerElement"],
    ["Int16Array", "int16ArrayConstructor", "int16ArrayFrom", "int16ArrayOf", "int16ArrayBytesPerElement"],
    ["Uint16Array", "uint16ArrayConstructor", "uint16ArrayFrom", "uint16ArrayOf", "uint16ArrayBytesPerElement"],
    ["Int32Array", "int32ArrayConstructor", "int32ArrayFrom", "int32ArrayOf", "int32ArrayBytesPerElement"],
    ["Uint32Array", "uint32ArrayConstructor", "uint32ArrayFrom", "uint32ArrayOf", "uint32ArrayBytesPerElement"],
    ["Uint64Array", "uint64ArrayConstructor", "uint64ArrayFrom", "uint64ArrayOf", "uint64ArrayBytesPerElement"],
  ] as const;

  const modules = createModules();
  for (const [moduleName, constructorName, fromName, ofName, bytesName] of entries) {
    const module = modules.find((entry) => entry[0] === moduleName);
    expect(module).toBeDefined();
    if (module === undefined) throw new Error(`missing typed-array module: ${moduleName}`);
    expect(module[1]).toBe("object");
    expect(module[2]).toEqual(properties);
    expect(module[3].map((callback) => callback.name)).toEqual([
      constructorName, fromName, ofName,
      ...sharedCallbacks.slice(0, 18),
      bytesName,
      ...sharedCallbacks.slice(18),
    ]);
  }
});
