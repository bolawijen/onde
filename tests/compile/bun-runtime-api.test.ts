import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("Bun.nanoseconds returns its clock value in the result register", async () => {
  const result = await compileAndRun(
    "const currentTime = Bun.nanoseconds();\n" +
    "if (currentTime > 0) process.exit(31);\n" +
    "process.exit(32);\n",
  );
  expect(result.exitCode).toBe(31);
  expect(result.stderr).toBe("");
});

test("Bun.nanoseconds rejects unexpected arguments", () => {
  expect(() => compile("Bun.nanoseconds(1);"))
    .toThrow("Bun.nanoseconds accepts no arguments");
});
