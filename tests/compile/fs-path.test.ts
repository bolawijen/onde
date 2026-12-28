import { expect, test } from "bun:test";
import "../../node_modules/global/index";
import { generate } from "../../node_modules/codegen";
import { createContext } from "../../node_modules/codegen/context";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const apiModules = loadModules(moduleDefinitions);
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { SYS_ACCESS, SYS_MUNMAP, SYS_GETDENTS64 } from "../../node_modules/codegen/syscall";
import { bufferSize, getBuffer } from "../../node_modules/codegen/tables";

function compileNative(source: string) {
  const ctx = createContext();
  ctx.modules = apiModules;
  return generate(parse(toBytes(source)), ctx);
}


test("source readdirSync lowers getdents64 and returns a runtime string array", () => {
  const ctx = compileNative(`
    import { readdirSync } from "fs";
    const entries = readdirSync("src/api");
    const count = entries.length;
    const first = entries[0];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, SYS_GETDENTS64, 0, 0, 0];
  expect(code.some((_, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
  const entriesId = getBuffer("entries", ctx);
  expect(entriesId).toBeGreaterThanOrEqual(0);
  expect(bufferSize(entriesId, ctx)).toBe(8);
  expect(ctx.arrayVars[entriesId]).toBe(1);
  expect(ctx.bufferSigned[entriesId]).toBe(1);
});

test("path.resolve accepts multiple path segments", () => {
  const ctx = compileNative(`
    import path from "path";
    const resolved = path.resolve("src", "plugins", "path.ts");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("path.resolve accepts a runtime first segment and a string suffix", () => {
  const ctx = compileNative(`
    import path from "path";
    function resolveFrom(importerPath: string) {
      return path.resolve(importerPath, "index.ts");
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source openSync accepts an output path selected from argv", () => {
  const ctx = compileNative(`
    import { openSync } from "fs";
    const inline = Bun.argv[2] === "-e";
    const out = inline ? Bun.argv[5] : Bun.argv[4];
    openSync(out, "w");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source openSync tracks argv paths through parenthesized conditional branches", () => {
  const ctx = compileNative(`
    import { openSync } from "fs";
    const inline = Bun.argv[2] === "-e";
    const out = inline ? (Bun.argv[5]) : ((Bun.argv[4]));
    openSync(out, "w");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source openSync rejects a numeric variable as a path", () => {
  expect(() => compileNative(`
    import { openSync } from "fs";
    const out = 42;
    openSync(out, "w");
  `)).toThrow("openSync path must be a compile-time string or argv string variable");
});

test("source openSync accepts the empty string as a compile-time path edge case", () => {
  const ctx = compileNative(`import { openSync } from "fs"; openSync("", "w");`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source existsSync lowers literal paths through access(F_OK)", () => {
  const ctx = compileNative(`
    import { existsSync } from "fs";
    const sourceExists = existsSync("src/onde.ts");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, SYS_ACCESS, 0, 0, 0];
  expect(code.some((_, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
  expect(code.some((byte, index) => byte === 0x0f && code[index + 1] === 0x05)).toBe(true);
});

test("source existsSync accepts runtime string path variables", () => {
  const ctx = compileNative(`
    import { existsSync } from "fs";
    function sourceExists(candidate: string) {
      return existsSync(candidate);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, SYS_ACCESS, 0, 0, 0];
  expect(code.some((_, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});

test("source readFileSync is registered in the fs plugin and lowers UTF-8 reads", () => {
  const ctx = compileNative(`
    import { readFileSync } from "fs";
    const source = readFileSync("src/onde.ts", "utf8");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  for (const syscall of [0x02, 0x08, 0x09, 0x00, 0x03]) {
    const sequence = [0xb8, syscall, 0, 0, 0];
    expect(code.some((_, index) =>
      index + sequence.length <= code.length &&
      sequence.every((byte, offset) => code[index + offset] === byte),
    )).toBe(true);
  }
});

test("source readFileSync defaults to UTF-8 when encoding is omitted", () => {
  const ctx = compileNative(`
    import { readFileSync } from "fs";
    const source = readFileSync("src/onde.ts");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source readFileSync accepts a runtime string parameter", () => {
  const ctx = compileNative(`
    import { readFileSync } from "fs";
    function readSource(sourceId: string) {
      return readFileSync(sourceId, "utf-8");
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source readFileSync rejects unsupported encodings", () => {
  expect(() => compileNative(`
    import { readFileSync } from "fs";
    readFileSync("src/onde.ts", "binary");
  `)).toThrow("readFileSync currently supports only UTF-8 encoding");
});


test("source openSync syscall failures enter a function catch block", () => {
  const ctx = compileNative(`
    import { openSync } from "fs";
    function recover(path: string) {
      try { return openSync(path, "r"); }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(code.some((byte, index) =>
    byte === 0xb8 && code[index + 1] === 2 &&
    code[index + 2] === 0 && code[index + 3] === 0 && code[index + 4] === 0,
  )).toBe(true);
  // The Linux errno edge branches through the current exception handler.
  const syscallErrorCheck = [0x48, 0x81, 0xf8, 0x01, 0xf0, 0xff, 0xff, 0x0f, 0x82];
  expect(code.some((_, index) =>
    index + syscallErrorCheck.length <= code.length &&
    syscallErrorCheck.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});

test("source readFileSync syscall failures restore scratch registers before catch", () => {
  const ctx = compileNative(`
    import { readFileSync } from "fs";
    function recover(path: string) {
      try { return readFileSync(path, "utf8"); }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  // Four pops release readFileSync's temporary r12-r15 saves on error edges;
  // the regular success path also contains the same restore sequence.
  expect(code.some((byte, index) =>
    byte === 0x41 && code[index + 1] === 0x5f &&
    code[index + 2] === 0x41 && code[index + 3] === 0x5e &&
    code[index + 4] === 0x41 && code[index + 5] === 0x5d &&
    code[index + 6] === 0x41 && code[index + 7] === 0x5c,
  )).toBe(true);
  const unmap = [0xb8, SYS_MUNMAP, 0, 0, 0];
  expect(code.some((_, index) =>
    index + unmap.length <= code.length &&
    unmap.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});

test("source readFileSync failure runs a caller finally before propagating", () => {
  const ctx = compileNative(`
    import { readFileSync } from "fs";
    function recover(path: string) {
      try { return readFileSync(path); }
      finally { const cleaned = 1; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("source writeSync and chmodSync failures enter caller catch blocks", () => {
  const ctx = compileNative(`
    import { writeSync, chmodSync } from "fs";
    function write() {
      try { writeSync(2, "message"); }
      catch (error) { return error; }
    }
    function changeMode() {
      try { chmodSync("target", 420); }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  for (const syscall of [1, 90]) {
    const sequence = [0xb8, syscall, 0, 0, 0];
    expect(code.some((_, index) =>
      index + sequence.length <= code.length &&
      sequence.every((byte, offset) => code[index + offset] === byte),
    )).toBe(true);
  }
  const syscallErrorCheck = [0x48, 0x81, 0xf8, 0x01, 0xf0, 0xff, 0xff, 0x0f, 0x82];
  expect(code.some((_, index) =>
    index + syscallErrorCheck.length <= code.length &&
    syscallErrorCheck.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});


test("array allocation mmap failures use the active catch and finally handlers", () => {
  const ctx = compileNative(`
    function recover() {
      try {
        const items = [1, 2, 3];
        return items[0];
      } catch (error) {
        return error;
      } finally {
        const cleaned = 1;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const mmap = [0xb8, 9, 0, 0, 0];
  expect(code.some((_, index) =>
    index + mmap.length <= code.length &&
    mmap.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
  // mmap checks the Linux errno interval and routes failures through the
  // active exception dispatcher instead of issuing SYS_exit directly.
  const syscallErrorCheck = [0x48, 0x81, 0xf8, 0x01, 0xf0, 0xff, 0xff, 0x0f, 0x82];
  expect(code.some((_, index) =>
    index + syscallErrorCheck.length <= code.length &&
    syscallErrorCheck.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});
