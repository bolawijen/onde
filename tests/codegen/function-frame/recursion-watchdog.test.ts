import { expect, test } from "bun:test";
import { compile } from "../../harness";
import { expectFunctionStackWatchdog } from "../control-flow/watchdog";

test("recursive function entry reserves and restores its native frame budget", () => {
  const ctx = compile("function recurse(): number { return recurse(); } recurse();");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expectFunctionStackWatchdog(ctx);
});

test("throwing recursive functions still lower the shared stack release path", () => {
  const ctx = compile('function fail() { throw "bad"; } fail();');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expectFunctionStackWatchdog(ctx);
});
