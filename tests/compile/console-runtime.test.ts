import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("console.log writes a source-backed string literal", async () => {
  const result = await compileAndRun('console.log("hello, world");\\n');
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("hello, world\\n");
  expect(result.stderr).toBe("");
});

test("console.log formats a positive runtime integer", async () => {
  const result = await compileAndRun("let value = 0;\nvalue = value + 42;\nconsole.log(value);\n");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("42\n");
  expect(result.stderr).toBe("");
});

test("console.log formats a negative runtime integer", async () => {
  const result = await compileAndRun("let value = 0;\nvalue = value - 42;\nconsole.log(value);\n");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("-42\n");
  expect(result.stderr).toBe("");
});

test("console.log formats a zero runtime integer", async () => {
  const result = await compileAndRun("let value = 1;\nvalue = value - 1;\nconsole.log(value);\n");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n");
  expect(result.stderr).toBe("");
});

test("console.log separates runtime and literal arguments", async () => {
  const result = await compileAndRun("let value = 0;\nvalue = value + 42;\nconsole.log(\"value\", value, \"ready\");\n");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("value 42 ready\n");
  expect(result.stderr).toBe("");
});

test("console.error formats runtime integer arguments on stderr", async () => {
  const result = await compileAndRun("let status = 0;\nstatus = status + 7;\nconsole.error(\"status\", status);\n");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("status 7\n");
});
