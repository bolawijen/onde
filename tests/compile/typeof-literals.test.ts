import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("typeof classifies primitive literals", async () => {
  const result = await compileAndRun(`
if (typeof 1 === "number") console.log(1);
if (typeof "x" === "string") console.log(2);
if (typeof true === "boolean") console.log(3);
if (typeof null === "object") console.log(4);
if (typeof undefined === "undefined") console.log(5);
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n2\n3\n4\n5\n");
});
