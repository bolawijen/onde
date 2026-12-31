import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Number safe integer bounds are compile-time constants", async () => {
  const result = await compileAndRun(
    "console.log(Number.MAX_SAFE_INTEGER); console.log(Number.MIN_SAFE_INTEGER);",
  );
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("9007199254740991\\n-9007199254740991\\n");
  expect(result.stderr).toBe("");
});
