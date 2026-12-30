import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import {
  PATCH_ABS32,
  PATCH_ABS32_SIGNED,
  PATCH_RIP_REL32_TAIL4,
  patchValue,
  validatePatches,
  movPatch,
  movPatchKind,
  patchImm32,
  patchImm32Kind,
} from "../../../node_modules/codegen/patch";

test("patchImm32 defaults to an unsigned absolute relocation", () => {
  const ctx = createContext();
  ctx.internPool.push(0x41);
  const offset = patchImm32(ctx, 0);
  expect(offset).toBe(0);
  expect(ctx.instructs.length).toBe(4);
  expect(ctx.patchOffsets).toEqual([0]);
  expect(ctx.patchIndexes).toEqual([0]);
  expect(ctx.patchKinds).toEqual([PATCH_ABS32]);
});

test("patchImm32Kind preserves an explicit signed relocation", () => {
  const ctx = createContext();
  ctx.internPool.push(0x41);
  patchImm32Kind(ctx, 0, PATCH_ABS32_SIGNED);
  expect(ctx.patchKinds).toEqual([PATCH_ABS32_SIGNED]);
});

test("movPatch defaults to an unsigned absolute relocation", () => {
  const ctx = createContext();
  ctx.internPool.push(0x41);
  const offset = movPatch(8, 0, ctx);
  expect(offset).toBe(2);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toEqual([0x41, 0xb8, 0, 0, 0, 0]);
  expect(ctx.patchKinds).toEqual([PATCH_ABS32]);
});

test("movPatchKind preserves an explicit signed relocation", () => {
  const ctx = createContext();
  ctx.internPool.push(0x41);
  movPatchKind(0, 0, ctx, PATCH_ABS32_SIGNED);
  expect(ctx.patchKinds).toEqual([PATCH_ABS32_SIGNED]);
});

test("RIP-relative relocation includes trailing immediate bytes in its base", () => {
  const ctx = createContext();
  ctx.internPool.push(0, 0, 0, 0, 0, 0, 0, 0);
  ctx.instructs.push(0xf0, 0x48, 0x81, 0x2d);
  const operand = patchImm32Kind(ctx, 0, PATCH_RIP_REL32_TAIL4);
  ctx.instructs.push(64, 0, 0, 0);
  const dataAddress = 0x401000;

  expect(() => validatePatches(ctx, dataAddress)).not.toThrow();
  expect(patchValue(ctx, 0, dataAddress)).toBe(dataAddress - (0x400000 + 0xe8 + operand + 8));
});
