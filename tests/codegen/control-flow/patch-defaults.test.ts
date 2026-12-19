import { expect, test } from "bun:test";
import { createContext } from "../../../src/node_modules/compiler/context";
import {
  PATCH_ABS32,
  PATCH_ABS32_SIGNED,
  movPatch,
  movPatchKind,
  patchImm32,
  patchImm32Kind,
} from "../../../src/node_modules/compiler/patch";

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
