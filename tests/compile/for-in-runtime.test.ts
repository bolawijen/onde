import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function compileAndRun(source: string, directory: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const sourcePath = join(directory, "for-in-runtime.ts");
  const executablePath = join(directory, "for-in-runtime.elf");
  writeFileSync(sourcePath, source);

  const compiler = Bun.spawn(["bun", "node_modules/onde/index.ts", "build", sourcePath, "-o", executablePath], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [compileOut, compileErr, compileCode] = await Promise.all([
    new Response(compiler.stdout).text(),
    new Response(compiler.stderr).text(),
    compiler.exited,
  ]);
  if (compileCode !== 0)
    throw new Error(`Onde compilation failed (${compileCode})\n${compileOut}\n${compileErr}`);

  const program = Bun.spawn([executablePath], { stdout: "pipe", stderr: "pipe", cwd: directory });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(program.stdout).text(),
    new Response(program.stderr).text(),
    program.exited,
  ]);
  return { exitCode, stdout, stderr };
}

test("for-in iterates runtime array indices as stable string keys", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-for-in-array-"));
  try {
    const result = await compileAndRun(`
      const values = [10, 20];
      values.push(30);
      let count = 0;
      let total = 0;
      for (const key in values) {
        count++;
        if (key === "0") total += 1;
        if (key === "1") total += 2;
        if (key === "2") total += 4;
      }
      process.exit(count === 3 && total === 7 ? 41 : 42);
    `, directory);
    expect(result.exitCode).toBe(41);
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("for-in iterates runtime object own keys", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-for-in-object-"));
  try {
    const result = await compileAndRun(`
      const record = { first: 1, second: 2 };
      record.first = 10;
      let total = 0;
      for (const key in record) {
        if (key === "first") total += record.first;
        if (key === "second") total += record.second;
      }
      process.exit(total === 12 ? 51 : 52);
    `, directory);
    expect(result.exitCode).toBe(51);
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("nested runtime for-in loops keep independent iterator state", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-for-in-nested-"));
  try {
    const result = await compileAndRun(`
      const outer = [1, 2];
      const inner = [3, 4, 5];
      let count = 0;
      for (const outerKey in outer) {
        for (const innerKey in inner) {
          count++;
        }
      }
      process.exit(count === 6 ? 61 : 62);
    `, directory);
    expect(result.exitCode).toBe(61);
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
