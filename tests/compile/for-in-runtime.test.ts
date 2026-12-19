import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("for-in iterates runtime array indices as stable string keys", async () => {
  const result = await compileAndRun(`
    const values = [10, 20];
    values.push(30);
    let count = 0;
    let truthyKeys = 0;
    for (const key in values) {
      count++;
      if (key) truthyKeys++;
    }
    process.exit(count === 3 && truthyKeys === 3 ? 41 : 42);
  `);
  expect(result.exitCode).toBe(41);
  expect(result.stderr).toBe("");
});

test("for-in iterates runtime object own keys", async () => {
  const result = await compileAndRun(`
    const record = { first: 1, second: 2 };
    record.first = 10;
    let count = 0;
    let total = 0;
    for (const key in record) {
      count++;
      total += record.first + record.second;
    }
    process.exit(count === 2 && total === 24 ? 51 : 52);
  `);
  expect(result.exitCode).toBe(51);
  expect(result.stderr).toBe("");
});

test("nested runtime for-in loops keep independent iterator state", async () => {
  const result = await compileAndRun(`
    const outer = [1, 2];
    const inner = [3, 4, 5];
    let count = 0;
    for (const outerKey in outer) {
      for (const innerKey in inner) {
        count++;
      }
    }
    process.exit(count === 6 ? 61 : 62);
  `);
  expect(result.exitCode).toBe(61);
  expect(result.stderr).toBe("");
});
