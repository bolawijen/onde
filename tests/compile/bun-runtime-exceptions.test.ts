import { expect, test } from "bun:test";
import "../../node_modules/global/index";
import { generate } from "../../node_modules/codegen";
import { createContext } from "../../node_modules/codegen/context";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const apiModules = loadModules(moduleDefinitions);
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { SYS_CLOCK_GETTIME } from "../../node_modules/codegen/syscall";

function compileNative(source: string) {
  const ctx = createContext();
  ctx.modules = apiModules;
  return generate(parse(toBytes(source)), ctx);
}

test("Bun.nanoseconds restores its stack allocation before catch on syscall failure", () => {
  const ctx = compileNative(`
    function recover() {
      try { Bun.nanoseconds(); }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, SYS_CLOCK_GETTIME, 0, 0, 0];
  expect(code.some((_, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
  // The exceptional edge releases the 16-byte timespec before dispatch.
  expect(code.some((byte, index) =>
    byte === 0x48 && code[index + 1] === 0x83 &&
    code[index + 2] === 0xc4 && code[index + 3] === 0x10,
  )).toBe(true);
  const syscallErrorCheck = [0x48, 0x81, 0xf8, 0x01, 0xf0, 0xff, 0xff, 0x0f, 0x82];
  expect(code.some((_, index) =>
    index + syscallErrorCheck.length <= code.length &&
    syscallErrorCheck.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});


test("runtime-sized Bytes allocation propagates mmapRegister failures", () => {
  const ctx = compileNative(`
    const source = Bun.argv[2];
    function recover() {
      try {
        const copy = new Bytes(source.length);
        return copy;
      } catch (error) {
        return error;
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
  // Register-sized mmap uses the same Linux syscall errno-range check as fixed mmap.
  const syscallErrorCheck = [0x48, 0x81, 0xf8, 0x01, 0xf0, 0xff, 0xff, 0x0f, 0x82];
  expect(code.some((_, index) =>
    index + syscallErrorCheck.length <= code.length &&
    syscallErrorCheck.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});
