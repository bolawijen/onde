import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("Bun.nanoseconds returns its clock value in the result register", async () => {
  const result = await compileAndRun(
    "const currentTime = Bun.nanoseconds();\n" +
    "console.log(currentTime);\n",
  );
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(Number(result.stdout.trim())).toBeGreaterThan(0);
});

test("Bun.nanoseconds rejects unexpected arguments", () => {
  expect(() => compile("Bun.nanoseconds(1);"))
    .toThrow("Bun.nanoseconds accepts no arguments");
});
