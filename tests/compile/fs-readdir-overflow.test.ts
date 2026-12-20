import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileAndRun } from "../harness";

test("readdirSync capacity overflow enters the caller catch handler", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-fs-readdir-overflow-"));
  try {
    for (let index = 0; index < 8193; index++)
      writeFileSync(join(directory, "entry-" + index), "");

    const source = [
      'import { readdirSync } from "fs";',
      "function readEntries() {",
      "  try {",
      "    const entries = readdirSync(" + JSON.stringify(directory) + ");",
      "    process.exit(42);",
      "  } catch (error) {",
      "    process.exit(41);",
      "  }",
      "}",
      "readEntries();",
    ].join("\n");
    const result = await compileAndRun(source);
    expect(result.exitCode).toBe(41);
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
