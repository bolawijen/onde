import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Array instance push and pop preserve mutation, return values, and length at runtime", async () => {
  const result = await compileAndRun(`
    let values = [7];
    let firstLength = values.push(12, 13);
    let emptyPushLength = values.push();
    let last = values.pop();
    let previous = values.pop();
    let currentLength = values.length;
    if (firstLength == 3) {
      if (emptyPushLength == 3) {
        if (last == 13) {
          if (previous == 12) {
            if (currentLength == 1) process.exit(31);
          }
        }
      }
    }
    process.exit(32);
  `);
  expect(result.exitCode).toBe(31);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array instance push preserves argument order", async () => {
  const result = await compileAndRun(`
    let values = [1];
    let length = values.push(2, 3);
    length = values.push(4);
    let last = values.pop();
    let previous = values.pop();
    let firstAdded = values.pop();
    if (length == 4 && last == 4 && previous == 3 &&
        firstAdded == 2 && values.length == 1) process.exit(41);
    process.exit(42);
  `);
  expect(result.exitCode).toBe(41);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array instance push works inside a function", async () => {
  const result = await compileAndRun(`
    function append() {
      let values = [7];
      values.push(12);
      return values.pop();
    }
    let last = append();
    if (last == 12) process.exit(51);
    process.exit(52);
  `);
  expect(result.exitCode).toBe(51);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("delete clears an array slot without changing its length", async () => {
  const result = await compileAndRun(`
    let values = [7, 12];
    delete values[0];
    if (values.length == 2) {
      if (values[0] == 0) {
        if (values[1] == 12) process.exit(61);
      }
    }
    process.exit(62);
  `);
  expect(result.exitCode).toBe(61);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("nested array access reads an element through both indexes", async () => {
  const result = await compileAndRun(`
    let values = [[5, 8], [13, 21]];
    if (values[1][0] == 13) process.exit(71);
    process.exit(72);
  `);
  expect(result.exitCode).toBe(71);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("computed push values preserve the array receiver in a binding register", async () => {
  const result = await compileAndRun(`
    const rows = [17];
    let value = 21;
    rows.push(value + 1);
    console.log(rows[0]);
    console.log(rows[1]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("17\n22\n");
});
