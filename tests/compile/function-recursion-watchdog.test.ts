import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";
import {
  runInfiniteSourceWithElapsed, runWithFunctionStackBudget,
} from "../support/run-watchdog";

const recursiveSource = "function recurse(): number { return recurse(); } recurse();";

test("unbounded recursive calls exit before exhausting the native stack", async () => {
  const result = await runInfiniteSourceWithElapsed(recursiveSource);
  expect(result.exitCode).toBe(124);
  expect(result.elapsedMs).toBeLessThan(2000);
}, 15000);

test("mock stack budget stops recursion after two frame reservations", async () => {
  const result = await runWithFunctionStackBudget(recursiveSource, 2n);
  expect(result.reservationBytes).toBeGreaterThanOrEqual(64);
  expect(result.exitCode).toBe(124);
  expect(result.elapsedMs).toBeLessThan(2000);
}, 15000);

test("mock stack budget is restored between independent calls", async () => {
  const result = await runWithFunctionStackBudget(
    "function leaf(): number { return 1; } leaf(); leaf();",
    1n,
  );
  expect(result.reservationBytes).toBeGreaterThanOrEqual(64);
  expect(result.exitCode).toBe(0);
}, 15000);

test("recursive returns release the frame budget between independent calls", async () => {
  const result = await compileAndRun(`
    function descend(n: number) {
      if (n === 0) return;
      descend(n - 1);
    }
    descend(6000);
    descend(6000);
    console.log("ok");
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("ok\n");
  expect(result.stderr).toBe("");
}, 15000);
