import { expect, test } from "bun:test";
import { compile } from "../../harness";
import { expectFunctionStackWatchdog } from "../control-flow/watchdog";

test("recursive function entry reserves and restores its native frame budget", () => {
  const ctx = compile("function recurse(): number { return recurse(); } recurse();");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expectFunctionStackWatchdog(ctx);
});
