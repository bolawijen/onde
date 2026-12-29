import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("undefined is a value and nullish literals select the fallback", async () => {
  const result = await compileAndRun(`
function isUndefined(value: unknown) {
  if (value === undefined) return 1;
  return 0;
}
console.log(isUndefined(undefined));
if ((undefined ?? 7) === 7) console.log(2);
if ((null ?? 8) === 8) console.log(3);
if ((false ?? 9) === false) console.log(4);
if (undefined === null) console.log(5);
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n2\n3\n4\n");
});
