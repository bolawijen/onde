import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("runtime string length counts JavaScript UTF-16 code units", async () => {
  const result = await compileAndRun(
    "let value = \"é\"; value = value + \"😀\"; console.log(value.length);",
  );

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("3\n");
});
