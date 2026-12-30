import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";
import { runInfiniteSourceWithElapsed } from "../support/run-watchdog";

test("unbounded recursive calls exit before exhausting the native stack", async () => {
  const source = "function recurse(): number { return recurse(); } recurse();";
  const result = await runInfiniteSourceWithElapsed(source);
  expect(result.exitCode).toBe(124);
  expect(result.elapsedMs).toBeLessThan(2000);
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
  expect(result.stdout).toBe("ok\\n");
  expect(result.stderr).toBe("");
}, 15000);

test("recursive exception propagation releases every active frame reservation", async () => {
  const result = await compileAndRun(`
    function failAtBottom(n: number) {
      if (n === 0) throw new Error("stop");
      failAtBottom(n - 1);
    }
    function descend(n: number) {
      if (n === 0) return;
      descend(n - 1);
    }
    function main() {
      try {
        failAtBottom(40);
      } catch (error) {
        console.log("caught");
      }
      descend(6000);
      console.log("ok");
    }
    main();
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("caught\\nok\\n");
  expect(result.stderr).toBe("");
}, 15000);
