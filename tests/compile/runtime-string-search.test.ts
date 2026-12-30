import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("runtime includes retries overlapping UTF-8 prefixes and stops at the terminator", async () => {
  const result = await compileAndRun(`
    const text = Bun.argv[2];
    if (!text.includes("aaé")) process.exit(1);
    if (text.includes("éx")) process.exit(2);
    if (!text.includes("")) process.exit(3);
    if (Bun.argv[3].includes("x")) process.exit(4);
    if (true !== text.includes("é")) process.exit(5);
  `, { args: ["aaaé"] });
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});
