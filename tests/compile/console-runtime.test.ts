import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("console.log formats a positive runtime integer", async () => {
  const result = await compileAndRun(\`
    let value = 0;
    value = value + 42;
    console.log(value);
  \`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("42\\n");
  expect(result.stderr).toBe("");
});

test("console.log formats a negative runtime integer", async () => {
  const result = await compileAndRun(\`
    let value = 0;
    value = value - 42;
    console.log(value);
  \`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("-42\\n");
  expect(result.stderr).toBe("");
});

test("console.log formats a zero runtime integer", async () => {
  const result = await compileAndRun(\`
    let value = 1;
    value = value - 1;
    console.log(value);
  \`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\\n");
  expect(result.stderr).toBe("");
});

test("console.log separates runtime and literal arguments", async () => {
  const result = await compileAndRun(\`
    let value = 0;
    value = value + 42;
    console.log("value", value, "ready");
  \`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("value 42 ready\\n");
  expect(result.stderr).toBe("");
});

test("console.error formats runtime integer arguments on stderr", async () => {
  const result = await compileAndRun(\`
    let status = 0;
    status = status + 7;
    console.error("status", status);
  \`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("status 7\\n");
});
