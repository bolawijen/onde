import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("native Thread handles can be started before joining the batch", async () => {
  const result = await compileAndRun(`
    function run(value: number): number { return value + 1; }
    const workers = [];
    workers.push(new Thread(run, 40));
    workers.push(new Thread(run, 41));
    const firstWorker = workers[0];
    const secondWorker = workers[1];
    const first = firstWorker.asyncJoin();
    const second = secondWorker.asyncJoin();
    if (first !== 41 || second !== 42) process.exit(3);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});
