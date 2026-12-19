import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function compileAndRun(source: string, directory: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const sourcePath = join(directory, "fs-runtime.ts");
  const executablePath = join(directory, "fs-runtime.elf");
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

  const program = Bun.spawn([executablePath], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(program.stdout).text(),
    new Response(program.stderr).text(),
    program.exited,
  ]);
  return { exitCode, stdout, stderr };
}


test("readdirSync returns a runtime array with the directory entry count", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-fs-readdir-length-"));
  const entriesDirectory = join(directory, "entries");
  mkdirSync(entriesDirectory);
  writeFileSync(join(entriesDirectory, "readdir-marker.txt"), "marker");

  try {
    const source = `
      import { readdirSync } from "fs";
      const entries = readdirSync(${JSON.stringify(entriesDirectory)});
      if (entries.length === 1) process.exit(11);
      process.exit(12);
    `;
    const result = await compileAndRun(source, directory);
    expect(result.exitCode).toBe(11);
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("readdirSync array elements are usable as runtime path strings", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-fs-readdir-item-"));
  const entriesDirectory = join(directory, "entries");
  mkdirSync(entriesDirectory);
  writeFileSync(join(entriesDirectory, "readdir-marker.txt"), "marker");

  try {
    const source = `
      import { readdirSync, existsSync } from "fs";
      const entries = readdirSync(${JSON.stringify(entriesDirectory)});
      const entryPath = ${JSON.stringify(entriesDirectory)} + "/" + entries[0];
      if (existsSync(entryPath)) process.exit(21);
      process.exit(22);
    `;
    const result = await compileAndRun(source, directory);
    expect(result.exitCode).toBe(21);
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("native filesystem syscalls open, write, read, close, exists, and errno detection", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-fs-syscall-"));
  const target = join(directory, "payload.txt");
  const missing = join(directory, "missing", "payload.txt");

  try {
    const source = `
      import { openSync, writeSync, closeSync, readFileSync, existsSync } from "fs";

      const fd = openSync(${JSON.stringify(target)}, "w");
      writeSync(1, "after-open\\n");
      writeSync(fd, "payload\\n");
      writeSync(1, "after-write\\n");
      closeSync(fd);
      writeSync(1, "after-close\\n");

      if (existsSync(${JSON.stringify(target)})) writeSync(1, "exists\\n");

      readFileSync(${JSON.stringify(target)}, "utf8");
      writeSync(1, "read\\n");

    `;

    const result = await compileAndRun(source, directory);
    if (result.exitCode !== 0) throw new Error("native filesystem program failed (" + result.exitCode + ")\nstdout:\n" + result.stdout + "\nstderr:\n" + result.stderr);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("after-open\nafter-write\nafter-close\nexists\nread\n");
    expect(readFileSync(target, "utf8")).toBe("payload\n");
    const missingSource = 'import { openSync } from "fs";\nopenSync(' + JSON.stringify(missing) + ', "r");';
    const missingResult = await compileAndRun(missingSource, directory);
    expect(missingResult.exitCode).toBe(1);
    expect(missingResult.stderr).toContain("uncaught exception");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
