import { expect, test } from "bun:test";
import { compile } from "../harness";
import { SYS_CLOCK_GETTIME, SYS_MMAP } from "../../node_modules/codegen/syscall";

function expectSyscallEmitter(source: string, syscallNumber: number): void {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, syscallNumber, 0, 0, 0];
  expect(code.some((_, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
}

test('mmap is a registered builtin module imported by its bare package specifier', () => {
  expectSyscallEmitter('import { mmap } from "mmap"; const memory = mmap(4096);', SYS_MMAP);
});

test('bun re-exports mmap from the dedicated mmap module', () => {
  expectSyscallEmitter('import { mmap } from "bun"; const memory = mmap(4096);', SYS_MMAP);
});

test('bun remains a registered builtin module imported by its bare package specifier', () => {
  expectSyscallEmitter('import { nanoseconds } from "bun"; const elapsed = nanoseconds();', SYS_CLOCK_GETTIME);
});

test("Bun remains a registered global namespace for its own APIs", () => {
  expectSyscallEmitter("const elapsed = Bun.nanoseconds();", SYS_CLOCK_GETTIME);
});

test("Bun.mmap delegates to the imported mmap module emitter", () => {
  expectSyscallEmitter("const memory = Bun.mmap(4096);", SYS_MMAP);
});
