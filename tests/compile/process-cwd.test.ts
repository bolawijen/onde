import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, compileAndRun } from "../harness";

test("process.cwd returns the executable working directory as a runtime string", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-process-cwd-"));

  try {
    const source = `
      import { cwd } from "process";
      const currentDirectory = cwd();
      console.log(currentDirectory);
    `;
    const result = await compileAndRun(source, { cwd: directory });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(directory + "\n");
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("process.cwd rejects arguments", () => {
  expect(() => compile(`
    import { cwd } from "process";
    cwd(".");
  `)).toThrow("process.cwd accepts no arguments");
});
