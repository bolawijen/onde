import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("runtime string length counts JavaScript UTF-16 code units", async () => {
  const result = await compileAndRun(
    "let value = \"é\"; value = value + \"😀\"; console.log(value.length);",
  );

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("3\n");
});

test("Bun.argv reads process arguments from the saved entry stack", async () => {
  const result = await compileAndRun(
    "const value = Bun.argv[2]; console.log(value.length);",
    { args: ["é😀"] },
  );

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("3\n");
});
