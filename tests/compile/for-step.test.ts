import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("classic for applies a compound increment before checking the next condition", async () => {
  const result = await compileAndRun(`
    let count = 0;
    for (let index = 0; index < 6; index += 2) {
      count = count + 1;
    }
    console.log(count);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("3\\n");
  expect(result.stderr).toBe("");
});
