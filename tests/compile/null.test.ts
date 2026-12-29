import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("null literal compares equal to itself", async () => {
  const result = await compileAndRun("if (null === null) console.log(1);");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n");
});

test("null passed to a function can be compared", async () => {
  const result = await compileAndRun(`
function isNull(value: unknown) {
  if (value === null) return 1;
  return 0;
}
console.log(isNull(null));
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n");
});
