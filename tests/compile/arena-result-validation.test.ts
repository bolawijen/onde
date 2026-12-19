import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Arena numeric result assertion accepts the expected value and rejects a mismatch", async () => {
  const valid = await compileAndRun(`
    const result = 42;
    process.exit(result !== 42);
  `);
  const invalid = await compileAndRun(`
    const result = 41;
    process.exit(result !== 42);
  `);

  expect(valid.exitCode).toBe(0);
  expect(valid.stdout).toBe("");
  expect(valid.stderr).toBe("");
  expect(invalid.exitCode).toBe(1);
  expect(invalid.stdout).toBe("");
  expect(invalid.stderr).toBe("");
});

test("Arena boolean result assertion checks true and false exactly", async () => {
  const valid = await compileAndRun(`
    const result = 1 < 2;
    process.exit(result !== true);
  `);
  const invalid = await compileAndRun(`
    const result = 2 < 1;
    process.exit(result !== true);
  `);

  expect(valid.exitCode).toBe(0);
  expect(invalid.exitCode).toBe(1);
});

test("Arena string result assertion checks concatenated and indexed values exactly", async () => {
  const valid = await compileAndRun(`
    const left = "hello ";
    const right = "onde";
    const result = left + right;
    process.exit(result !== "hello onde");
  `);
  const invalid = await compileAndRun(`
    const word = "native";
    const result = word[0];
    process.exit(result !== "x");
  `);

  expect(valid.exitCode).toBe(0);
  expect(invalid.exitCode).toBe(1);
});
