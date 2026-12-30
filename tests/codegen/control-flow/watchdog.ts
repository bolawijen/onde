import { expect } from "bun:test";
import type { CompileContext } from "../../../node_modules/codegen/context";
import { LOOP_WATCHDOG_BUDGET } from "../../../node_modules/codegen/watchdog";
import { PATCH_RIP_REL32 } from "../../../node_modules/codegen/patch";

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
  expect(contains(code, [0xb8, 0x3c, 0, 0, 0, 0xbf, 124, 0, 0, 0, 0x0f, 0x05])).toBe(true);
  const watchdog = operand - 4;
  const backedge = code.indexOf(0xe9, watchdog + 14);
  expect(backedge).toBeGreaterThanOrEqual(0);
  const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
  expect(backedge + 5 + view.getInt32(backedge + 1, true)).toBeLessThan(watchdog);
}
