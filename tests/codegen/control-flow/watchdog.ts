import { expect } from "bun:test";
import type { CompileContext } from "../../../node_modules/codegen/context";
import { FUNCTION_STACK_BUDGET_BYTES, LOOP_WATCHDOG_BUDGET } from "../../../node_modules/codegen/watchdog";
import { PATCH_RIP_REL32, PATCH_RIP_REL32_TAIL4 } from "../../../node_modules/codegen/patch";

function contains(code: Uint8Array, bytes: number[]): boolean {
  for (let start = 0; start <= code.length - bytes.length; start++) {
    let match = true;
    for (let index = 0; index < bytes.length; index++)
      if (code[start + index] !== bytes[index]) match = false;
    if (match) return true;
  }
  return false;
}

export function expectLoopWatchdog(ctx: CompileContext): void {
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(ctx.loopWatchdogOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.internPool.getUint64(ctx.loopWatchdogOffset)).toBe(LOOP_WATCHDOG_BUDGET);
  const patch = ctx.patchKinds.indexOf(PATCH_RIP_REL32);
  expect(patch).toBeGreaterThanOrEqual(0);
  const operand = ctx.patchOffsets[patch];
  expect(Array.from(code.subarray(operand - 4, operand))).toEqual([0xf0, 0x48, 0xff, 0x0d]);
  expect(contains(code, [0x0f, 0x84])).toBe(true);
  expect(ctx.loopWatchdogJumps).toHaveLength(1);
  const watchdog = operand - 4;
  const backedge = code.indexOf(0xe9, watchdog + 14);
  expect(backedge).toBeGreaterThanOrEqual(0);
  const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
  expect(backedge + 5 + view.getInt32(backedge + 1, true)).toBeLessThan(watchdog);
}

export function expectFunctionStackWatchdog(ctx: CompileContext): void {
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(ctx.functionStackOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.internPool.getUint64(ctx.functionStackOffset)).toBe(FUNCTION_STACK_BUDGET_BYTES);
  expect(ctx.functionStackWatchdogJumps).toHaveLength(1);
  const patches: number[] = [];
  for (let index = 0; index < ctx.patchOffsets.length; index++)
    if (ctx.patchKinds[index] === PATCH_RIP_REL32_TAIL4 &&
        ctx.patchIndexes[index] === ctx.functionStackOffset)
      patches.push(ctx.patchOffsets[index]);
  expect(patches).toHaveLength(2);
  expect(Array.from(code.subarray(patches[0] - 4, patches[0])))
    .toEqual([0xf0, 0x48, 0x81, 0x2d]);
  expect(Array.from(code.subarray(patches[1] - 4, patches[1])))
    .toEqual([0xf0, 0x48, 0x81, 0x05]);
  const entryCost = new DataView(code.buffer, code.byteOffset, code.byteLength)
    .getUint32(patches[0] + 4, true);
  expect(entryCost).toBeGreaterThanOrEqual(64);
  expect(entryCost).toBeLessThanOrEqual(0x7fffffff);
  let branch = false;
  for (let index = 0; index < code.length - 1; index++)
    if (code[index] === 0x0f && code[index + 1] === 0x88) branch = true;
  expect(branch).toBe(true);
}
