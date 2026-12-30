import { test, expect } from "bun:test";
import { compile } from "../../harness";
import { expectLoopWatchdog } from "./watchdog";

test("do-while with a constant true condition emits a native loop", () => {
  const ctx = compile("do ; while (true);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const repeat = bytes.findIndex((value, index) => value === 0x0f && bytes[index + 1] === 0x85);
  expect(repeat).toBeGreaterThanOrEqual(0);
  const code = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const target = repeat + 6 + code.getInt32(repeat + 2, true);
  const watchdog = bytes.findIndex((value, index) =>
    value === 0xf0 && bytes[index + 1] === 0x48 && bytes[index + 2] === 0xff && bytes[index + 3] === 0x0d);
  expect(target).toBe(watchdog);
  expectLoopWatchdog(ctx);
});
