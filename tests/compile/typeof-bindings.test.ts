import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("typeof classifies null and undefined bindings", async () => {
  const result = await compileAndRun(`
const absent = undefined;
const nothing = null;
let uninitialized;
if (typeof absent === "undefined") console.log(1);
if (typeof nothing === "object") console.log(2);
if (typeof uninitialized === "undefined") console.log(3);
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n2\n3\n");
});

test("nullish assignment updates the binding's typeof metadata", async () => {
  const result = await compileAndRun(`
let value = null;
value = undefined;
if (typeof value === "undefined") console.log(1);
value = null;
if (typeof value === "object") console.log(2);
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n2\n");
});
