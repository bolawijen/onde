import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";
test("function register allocation keeps globals in their data slots", async () => {
  const source = [
    "let total = 4;",
    "function update() {",
    "  let increment = 3;",
    "  total += increment;",
    "  return total;",
    "}",
    "if (update() !== 7 || total !== 7) process.exit(1);",
  ].join("\n");
  const result = await compileAndRun(source);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

