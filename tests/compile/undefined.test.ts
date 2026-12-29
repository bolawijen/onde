import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("undefined is a value and nullish literals select the fallback", async () => {
  const result = await compileAndRun(`
if ((undefined ?? 7) === 7) console.log(1);
if ((null ?? 8) === 8) console.log(2);
if ((false ?? 9) === false) console.log(3);
if (undefined === null) console.log(4);
if (undefined == null) console.log(5);
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n2\n3\n5\n");
});
