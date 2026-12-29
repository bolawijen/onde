import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("native source parser lowers exported variable declarations", async () => {
  const result = await compileAndRun(`
    export const answer = 42;
    console.log(answer);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("42\n");
});
