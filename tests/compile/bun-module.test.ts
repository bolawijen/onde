import { expect, test } from "bun:test";
import { compile } from "../harness";
import { SYS_MMAP } from "../../node_modules/codegen/syscall";

function expectMmapEmitter(source: string): void {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const syscall = [0xb8, SYS_MMAP, 0, 0, 0];
  expect(code.some((_, index) =>
    index + syscall.length <= code.length &&
    syscall.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
}

test('bun is a registered builtin module imported by its bare package specifier', () => {
  expectMmapEmitter('import { mmap } from "bun"; const memory = mmap(4096);');
});

test("Bun is a registered global namespace backed by the same bun module emitter", () => {
  expectMmapEmitter("const memory = Bun.mmap(4096);");
});
