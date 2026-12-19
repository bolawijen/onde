import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("for-in iterates runtime array indices", async () => {
  const result = await compileAndRun(`
    const values = [10, 20, 30];
    let count = 0;
    for (const key in values) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(3);
  expect(result.stderr).toBe("");
});

test("for-in iterates object own keys", async () => {
  const result = await compileAndRun(`
    const record = { first: 1, second: 2 };
    let count = 0;
    for (const key in record) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toBe("");
});

test("nested for-in loops keep independent iterator state", async () => {
  const result = await compileAndRun(`
    const outer = [1, 2];
    const inner = [3, 4, 5];
    let count = 0;
    for (const outerKey in outer) {
      for (const innerKey in inner) {
        count++;
      }
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(6);
  expect(result.stderr).toBe("");
});
