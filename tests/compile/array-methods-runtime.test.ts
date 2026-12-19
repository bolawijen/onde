import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function compileAndRun(source: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const directory = mkdtempSync(join(tmpdir(), "onde-array-methods-"));
  const sourcePath = join(directory, "array-methods.ts");
  const executablePath = join(directory, "array-methods.elf");
  try {
    writeFileSync(sourcePath, source);
    const compiler = Bun.spawn(
      ["bun", "node_modules/onde/index.ts", "build", sourcePath, "-o", executablePath],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [compileOut, compileErr, compileCode] = await Promise.all([
      new Response(compiler.stdout).text(),
      new Response(compiler.stderr).text(),
      compiler.exited,
    ]);
    if (compileCode !== 0)
      throw new Error(`Onde compilation failed (${compileCode})\n${compileOut}\n${compileErr}`);

    const program = Bun.spawn([executablePath], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(program.stdout).text(),
      new Response(program.stderr).text(),
      program.exited,
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("Array instance push and pop preserve mutation, return values, and length at runtime", async () => {
  const result = await compileAndRun(`
    let values = [7];
    let firstLength = values.push(12, 13);
    let emptyPushLength = values.push();
    let last = values.pop();
    let currentLength = values.length;
    if (firstLength == 3 && emptyPushLength == 3 &&
        last == 13 && currentLength == 2 && values[1] == 12) process.exit(31);
    process.exit(32);
  `);
  expect(result.exitCode).toBe(31);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array instance push expands nested static spreads in source order", async () => {
  const result = await compileAndRun(`
    let values = [1];
    let length = values.push(...[2, ...[3]], 4);
    let last = values.pop();
    let previous = values.pop();
    if (length == 4 && last == 4 && previous == 3 &&
        values.length == 2 && values[1] == 2) process.exit(41);
    process.exit(42);
  `);
  expect(result.exitCode).toBe(41);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array instance push mutates a string-array parameter visible to its caller", async () => {
  const result = await compileAndRun(`
    function append(values: string[], value: string) {
      values.push(value);
    }
    let values: string[] = [];
    append(values, "alpha");
    let last = values.pop();
    if (last == "alpha" && values.length == 0) process.exit(51);
    process.exit(52);
  `);
  expect(result.exitCode).toBe(51);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});
