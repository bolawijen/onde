import { expect, test } from "bun:test";
import { compileAndRun } from "../../harness";

test("conditional expression: true condition evaluates the true arm", async () => {
  const result = await compileAndRun(`
    const check = 1;
    const value = check === 1 ? 23 : 42;
    if (value == 23) console.log("true arm");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("true arm\n");
  expect(result.stderr).toBe("");
});

test("conditional expression: false condition evaluates the false arm", async () => {
  const result = await compileAndRun(`
    const check = 1;
    const value = check === 2 ? 23 : 42;
    if (value == 42) console.log("false arm");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("false arm\n");
  expect(result.stderr).toBe("");
});

test("nullish coalescing: numeric zero is preserved", async () => {
  const result = await compileAndRun(`
    const value = 0 ?? 5;
    if (value === 0) console.log("zero");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("zero\n");
  expect(result.stderr).toBe("");
});

test("nullish coalescing: false is preserved", async () => {
  const result = await compileAndRun(`
    const value = false ?? true;
    if (value === false) console.log("false");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("false\n");
  expect(result.stderr).toBe("");
});
