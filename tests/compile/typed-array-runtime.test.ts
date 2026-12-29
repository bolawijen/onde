import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Uint32Array allocation exits normally", async () => {
  const result = await compileAndRun(`
    const values = new Uint32Array(4);
    console.log("allocated");
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("allocated\n");
  expect(result.stderr).toBe("");
});

test("Uint32Array fixed-index word store exits normally", async () => {
  const result = await compileAndRun(`
    const values = new Uint32Array(4);
    values[3] = 42;
    console.log("stored");
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("stored\n");
  expect(result.stderr).toBe("");
});

test("Uint32Array fixed-index word load returns the stored value", async () => {
  const result = await compileAndRun(`
    const values = new Uint32Array(4);
    values[3] = 42;
    const result = values[3];
    console.log(result);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("42\n");
  expect(result.stderr).toBe("");
});

test("Uint32Array variable-index word store and load use the runtime index", async () => {
  const result = await compileAndRun(`
    const values = new Uint32Array(4);
    let index = 2;
    values[index] = 37;
    const result = values[index];
    console.log(result);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("37\n");
  expect(result.stderr).toBe("");
});

test("Uint32Array sequential indexed words preserve the last value", async () => {
  const result = await compileAndRun(`
    const values = new Uint32Array(4);
    values[0] = 3;
    values[1] = 5;
    values[2] = 7;
    values[3] = 42;
    const result = values[3];
    console.log(result);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("42\n");
  expect(result.stderr).toBe("");
});
