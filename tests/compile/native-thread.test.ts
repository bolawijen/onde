import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("native tasks join by handle, including repeated and direct joins", async () => {
  const result = await compileAndRun(`
    const Thread = globalThis.Thread;
    function run(arg: number): number { return arg + 1; }
    const a = new Thread(run, 41);
    const b = new Thread(run, 16);
    const y = b.asyncJoin();
    const x = a.asyncJoin();
    const z = a.asyncJoin();
    const immediate = new Thread(run, 11).asyncJoin();
    console.log(y); console.log(x); console.log(z); console.log(immediate);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("17\n42\n42\n12\n");
});


test("Thread is available as a direct global constructor", async () => {
  const result = await compileAndRun(`
    function run(arg: number): number { return arg + 1; }
    const task = new Thread(run, 41);
    console.log(task.asyncJoin());
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("42\\n");
});

test("a failed task reaches the joiner's exception handler", async () => {
  const result = await compileAndRun(`
    const Thread = globalThis.Thread;
    function run(x: number) { if (x === 2) throw 7; return x; }
    const a = new Thread(run, 2);
    try {
      const y = a.asyncJoin();
      process.exit(3);
    } catch {
      console.log(99);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("99\n");
});
