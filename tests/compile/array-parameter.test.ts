import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("indexed parameter reads check array identity and length", async () => {
  const result = await compileAndRun(`
    function select(values, index: number) { return values[index]; }
    console.log(select([7, 13], 1));
    console.log(select([], 0));
    console.log(select([9], -1));
    console.log(select(15, 0));
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("13\n0\n0\n0\n");
});
