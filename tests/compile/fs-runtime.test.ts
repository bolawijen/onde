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


test("readdirSync returns the names of directory entries as a runtime string array", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-fs-readdir-"));
  const entriesDirectory = join(directory, "entries");
  const marker = "readdir-marker.txt";
  mkdirSync(entriesDirectory);
  writeFileSync(join(entriesDirectory, marker), "marker");

  try {
    const source = `
      import { readdirSync, existsSync, writeSync } from "fs";
      const entries = readdirSync(${JSON.stringify(entriesDirectory)});
      writeSync(1, "after-readdir\\n");
      if (entries.length === 0) writeSync(1, "len-zero\\n");
      if (entries.length === 1) {
        writeSync(1, "len-one\\n");
        if (existsSync(${JSON.stringify(entriesDirectory)} + "/" + entries[0])) writeSync(1, "exists\\n");
        else writeSync(1, "missing\\n");
      }
      if (entries.length > 1) writeSync(1, "len-many\\n");
    `;
    const result = await compileAndRun(source, directory);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("after-readdir\\nlen-one\\nexists\\n");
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
