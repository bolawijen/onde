import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("for-in over an empty runtime array does not iterate", async () => {
  const result = await compileAndRun(`
    const values = [];
    let count = 0;
    for (const key in values) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("for-in over a one-element runtime array iterates once", async () => {
  const result = await compileAndRun(`
    const values = [10];
    let count = 0;
    for (const key in values) {
      count++;
    }
    process.exit(count);
  `);
  expect(result).toEqual({ exitCode: 1, stdout: "", stderr: "" });
});

test("for-in over a runtime array iterates every element", async () => {
  const result = await compileAndRun(`
    const values = [10, 20, 30, 40];
    let count = 0;
    for (const key in values) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(4);
  expect(result.stderr).toBe("");
});

test("for-in over a runtime array handles indices with two digits", async () => {
  const result = await compileAndRun(`
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    let count = 0;
    for (const key in values) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(12);
  expect(result.stderr).toBe("");
});

test("for-in iterates an object with one own key", async () => {
  const result = await compileAndRun(`
    const record = { first: 1 };
    let count = 0;
    for (const key in record) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toBe("");
});

test("for-in iterates every own key of an object", async () => {
  const result = await compileAndRun(`
    const record = { first: 1, second: 2, third: 3, fourth: 4 };
    let count = 0;
    for (const key in record) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(4);
  expect(result.stderr).toBe("");
});

test("for-in iterates numeric and string object keys", async () => {
  const result = await compileAndRun(`
    const record = { 3: 1, 1: 2, name: 3 };
    let count = 0;
    for (const key in record) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(3);
  expect(result.stderr).toBe("");
});

test("for-in over an empty object does not iterate", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in {}) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(0);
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
    process.exit(count);
  `);
  expect(result.exitCode).toBe(6);
  expect(result.stderr).toBe("");
});

test("three nested runtime for-in loops keep independent iterator state", async () => {
  const result = await compileAndRun(`
    const first = [1, 2];
    const second = [3, 4];
    const third = [5, 6];
    let count = 0;
    for (const firstKey in first) {
      for (const secondKey in second) {
        for (const thirdKey in third) {
          count++;
        }
      }
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(8);
  expect(result.stderr).toBe("");
});

test("for-in break exits the runtime array loop", async () => {
  const result = await compileAndRun(`
    const values = [1, 2, 3];
    let count = 0;
    for (const key in values) {
      count++;
      break;
    }
    console.log(count);
    process.exit(count);
  `);
  expect(result).toEqual({ exitCode: 1, stdout: "1\n", stderr: "" });
});

test("for-in continue advances to the next runtime array index", async () => {
  const result = await compileAndRun(`
    const values = [1, 2, 3, 4];
    let count = 0;
    for (const key in values) {
      count++;
      continue;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(4);
  expect(result.stderr).toBe("");
});

test("for-in break exits only the inner runtime array loop", async () => {
  const result = await compileAndRun(`
    const outer = [1, 2, 3];
    const inner = [4, 5, 6];
    let count = 0;
    for (const outerKey in outer) {
      for (const innerKey in inner) {
        count++;
        break;
      }
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(3);
  expect(result.stderr).toBe("");
});

test("for-in continue advances the inner runtime array loop", async () => {
  const result = await compileAndRun(`
    const outer = [1, 2];
    const inner = [3, 4, 5];
    let count = 0;
    for (const outerKey in outer) {
      for (const innerKey in inner) {
        count++;
        continue;
      }
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(6);
  expect(result.stderr).toBe("");
});

test("for-in break exits the runtime object loop", async () => {
  const result = await compileAndRun(`
    const record = { first: 1, second: 2, third: 3 };
    let count = 0;
    for (const key in record) {
      count++;
      break;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toBe("");
});

test("for-in continue advances through object keys", async () => {
  const result = await compileAndRun(`
    const record = { first: 1, second: 2, third: 3 };
    let count = 0;
    for (const key in record) {
      count++;
      continue;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(3);
  expect(result.stderr).toBe("");
});

test("for-in over an empty inline array literal does not iterate", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in []) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("for-in over a one-element inline array literal iterates once", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in [10]) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toBe("");
});

test("for-in over an inline array literal iterates every index", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in [10, 20, 30, 40, 50]) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(5);
  expect(result.stderr).toBe("");
});

test("for-in over an empty inline object literal does not iterate", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in {}) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("for-in over a one-key inline object literal iterates once", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in { first: 1 }) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toBe("");
});

test("for-in over an inline object literal iterates every own key", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in { first: 1, second: 2, third: 3, fourth: 4 }) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(4);
  expect(result.stderr).toBe("");
});

test("for-in over an inline object literal counts numeric and string keys", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in { 4: 1, 1: 2, label: 3 }) {
      count++;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(3);
  expect(result.stderr).toBe("");
});

test("for-in break exits an inline array literal loop", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in [1, 2, 3, 4]) {
      count++;
      break;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toBe("");
});

test("for-in continue advances through an inline array literal", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const key in [1, 2, 3, 4]) {
      count++;
      continue;
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(4);
  expect(result.stderr).toBe("");
});

test("nested for-in loops over inline array literals keep independent iterations", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (const outerKey in [1, 2]) {
      for (const innerKey in [3, 4, 5]) {
        count++;
      }
    }
    process.exit(count);
  `);
  expect(result.exitCode).toBe(6);
  expect(result.stderr).toBe("");
});

test("for-in runtime array keys are exact strings", async () => {
  const result = await compileAndRun(`
    const values = [10, 20, 30];
    for (const key in values) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n1\n2\n");
  expect(result.stderr).toBe("");
});

test("for-in runtime array keys format two-digit indices", async () => {
  const result = await compileAndRun(`
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    for (const key in values) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n");
  expect(result.stderr).toBe("");
});

test("for-in object keys preserve their names", async () => {
  const result = await compileAndRun(`
    const record = { first: 1, second: 2, third: 3 };
    for (const key in record) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("first\nsecond\nthird\n");
  expect(result.stderr).toBe("");
});

test("for-in object keys enumerate numeric keys before string keys", async () => {
  const result = await compileAndRun(`
    const record = { 4: 1, 1: 2, label: 3 };
    for (const key in record) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n4\nlabel\n");
  expect(result.stderr).toBe("");
});

test("for-in inline array literal keys are exact strings", async () => {
  const result = await compileAndRun(`
    for (const key in [10, 20, 30]) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n1\n2\n");
  expect(result.stderr).toBe("");
});

test("for-in inline object literal keys are exact strings", async () => {
  const result = await compileAndRun(`
    for (const key in { first: 1, second: 2 }) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("first\nsecond\n");
  expect(result.stderr).toBe("");
});

test("nested for-in runtime array keys stay independent", async () => {
  const result = await compileAndRun(`
    const outer = [1, 2];
    const inner = [3, 4];
    for (const outerKey in outer) {
      console.log(outerKey);
      for (const innerKey in inner) {
        console.log(innerKey);
      }
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n0\n1\n1\n0\n1\n");
  expect(result.stderr).toBe("");
});
test("three nested runtime for-in loops preserve every key", async () => {
  const result = await compileAndRun(`
    for (const firstKey in [1, 2]) {
      console.log(firstKey);
      for (const secondKey in [3, 4]) {
        console.log(secondKey);
        for (const thirdKey in [5, 6]) {
          console.log(thirdKey);
        }
      }
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n0\n0\n1\n1\n0\n1\n1\n0\n0\n1\n1\n0\n1\n");
  expect(result.stderr).toBe("");
});


test("for-in enumerates a number-array function parameter", async () => {
  const result = await compileAndRun(`
    function printKeys(values: number[]) {
      for (const key in values) {
        console.log(key);
      }
    }
    printKeys([10, 20, 30]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(["0", "1", "2", ""].join(String.fromCharCode(10)));
  expect(result.stderr).toBe("");
});

test("for-in assigns each runtime array key to an existing identifier", async () => {
  const result = await compileAndRun(`
    const values = [10, 20, 30];
    let key = "";
    for (key in values) {
      console.log(key);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(["0", "1", "2", ""].join(String.fromCharCode(10)));
  expect(result.stderr).toBe("");
});
