import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Atomics.add returns the old Int32 value and updates the element", async () => {
  const result = await compileAndRun(`
    const counter = new Int32Array(2);
    counter[1] = -2;
    const old = Atomics.add(counter, 1, 3);
    console.log(old);
    console.log(counter[1]);
    const next = Atomics.add(counter, 1, 1);
    console.log(next);
    console.log(counter[1]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("-2\n1\n1\n2\n");
});

test("Atomics.add returns the old unsigned 32-bit value before wraparound", async () => {
  const result = await compileAndRun(`
    const counter = new Uint32Array(1);
    counter[0] = 4294967295;
    const old = Atomics.add(counter, 0, 1);
    console.log(old);
    console.log(counter[0]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("4294967295\n0\n");
});

test("Atomics.add rejects an out-of-bounds index before accessing memory", async () => {
  const result = await compileAndRun(`
    const counter = new Int32Array(1);
    const old = Atomics.add(counter, 1, 1);
    console.log(old);
  `);
  expect(result.exitCode).not.toBe(0);
});
