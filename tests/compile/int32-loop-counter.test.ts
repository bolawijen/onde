import { expect, test } from "bun:test";
import { FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { compile, compileAndRun } from "../harness";
import { compileStage0 } from "../support/stage0";

function hasInt32Immediate(bytes: Uint8Array, extension: number, immediate: number): boolean {
  for (let offset = 0; offset < bytes.length; offset++) {
    // A 64-bit REX.W prefix belongs to the following 83 opcode.
    if (offset > 0 && (bytes[offset - 1] & 0xf8) === 0x48) continue;
    let cursor = offset;
    if (bytes[cursor] === 0x41) cursor++;
    if (bytes[cursor] !== 0x83 || cursor + 2 >= bytes.length) continue;
    const modrm = bytes[cursor + 1];
    if ((modrm & 0xc0) === 0xc0 && ((modrm >>> 3) & 7) === extension &&
        bytes[cursor + 2] === (immediate & 0xff)) return true;
  }
  return false;
}

test("bounded for counter compares and increments in 32-bit registers", () => {
  const ctx = compile(`
    let total = 0;
    for (let index = 0; index < 100; index++) {
      total = total + index;
    }
  `, { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasInt32Immediate(bytes, 7, 100)).toBe(true);
  expect(hasInt32Immediate(bytes, 0, 1)).toBe(true);
  expect(ctx.int32LoopCounterId).toBe(-1);
});

test("counter mutation in the loop body keeps the general-width path", () => {
  const ctx = compile(`
    for (let index = 0; index < 2; index++) {
      index = index + 1;
    }
  `, { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(hasInt32Immediate(bytes, 7, 2)).toBe(false);
});

test("32-bit loop counter preserves the final JavaScript number", async () => {
  const result = await compileAndRun(`
    let total = 0;
    for (let index = 2147483645; index < 2147483647; index++) {
      total = total + index;
    }
    console.log(index);
    console.log(total);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("2147483647\n4294967291\n");
});

test("counter lookahead restores the pre-tokenized condition on success and fallback", async () => {
  for (const step of ["i--", "i -= 2"]) {
    const ctx = await compileStage0(`
      let sum = 0;
      for (let i = 50; i > 17; ${step}) { sum += i; }
    `);
    expect(ctx.warningMessages).toEqual([]);
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    expect(hasInt32Immediate(bytes, 7, 17)).toBe(step === "i--");
  }
});
