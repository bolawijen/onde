import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("left shift result is preserved in the fourth function argument register", async () => {
  const result = await compileAndRun(`
    function consume(first: number, second: number, third: number, fourth: number): number {
      return fourth;
    }
    function run(left: number, count: number): number {
      return consume(1, 2, 3, left << count);
    }
    if (run(8, 2) !== 32) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("arithmetic right shift keeps the sign in the fourth function argument", async () => {
  const result = await compileAndRun(`
    function consume(first: number, second: number, third: number, fourth: number): number {
      return fourth;
    }
    function run(left: number, count: number): number {
      return consume(1, 2, 3, left >> count);
    }
    if (run(-32, 2) !== -8) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("unsigned right shift zero-extends the fourth function argument", async () => {
  const result = await compileAndRun(`
    function consume(first: number, second: number, third: number, fourth: number): number {
      return fourth;
    }
    function run(left: number, count: number): number {
      return consume(1, 2, 3, left >>> count);
    }
    if (run(-8, 1) !== 2147483644) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("computed shift count with a nested call preserves the fourth argument value", async () => {
  const result = await compileAndRun(`
    function next(value: number): number {
      return value + 1;
    }
    function consume(first: number, second: number, third: number, fourth: number): number {
      return fourth;
    }
    function run(left: number, count: number): number {
      return consume(1, 2, 3, left << next(count));
    }
    if (run(8, 1) !== 32) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("binary computed shift count preserves the fourth argument value", async () => {
  const result = await compileAndRun(`
    function consume(first: number, second: number, third: number, fourth: number): number {
      return fourth;
    }
    function run(left: number, count: number): number {
      return consume(1, 2, 3, left << (count + 1));
    }
    if (run(8, 1) !== 32) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("function return keeps RAX while evaluating a nested shift-count call", async () => {
  const result = await compileAndRun(`
    function next(value: number): number {
      return value + 1;
    }
    function shifted(left: number, count: number): number {
      return left << next(count);
    }
    if (shifted(8, 1) !== 32) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});
