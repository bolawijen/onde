import { test, expect } from "bun:test";
import { compile } from "../../harness";
import { expectLoopWatchdog } from "./watchdog";

test("while with a constant true condition emits a native loop", () => {
  const ctx = compile("while (true);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  const instructions = Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
  expect(instructions).toContain(0xe9);
  expectLoopWatchdog(ctx);
});
