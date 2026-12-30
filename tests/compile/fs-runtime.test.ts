import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { compile, compileAndRun } from "../harness";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
    const result = await compileAndRun(source, { cwd: directory });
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
      const entries = readdirSync(".");
      if (entries.length === 1 && existsSync(entries[0])) process.exit(21);
      process.exit(22);
    `;
    const result = await compileAndRun(source, { cwd: entriesDirectory });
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

    const result = await compileAndRun(source, { cwd: directory });
    if (result.exitCode !== 0) throw new Error("native filesystem program failed (" + result.exitCode + ")\nstdout:\n" + result.stdout + "\nstderr:\n" + result.stderr);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("after-open\nafter-write\nafter-close\nexists\nread\n");
    expect(readFileSync(target, "utf8")).toBe("payload\n");
    const missingSource = 'import { openSync } from "fs";\nopenSync(' + JSON.stringify(missing) + ', "r");';
    const missingResult = await compileAndRun(missingSource, { cwd: directory });
    expect(missingResult.exitCode).toBe(1);
    expect(missingResult.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("writeSync returns the number of UTF-8 bytes written", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-fs-write-result-"));
  const target = join(directory, "payload.txt");

  try {
    const source = `
      import { openSync, writeSync, closeSync } from "fs";
      const fd = openSync(${JSON.stringify(target)}, "w");
      const written = writeSync(fd, "café");
      const emptyWritten = writeSync(fd, "");
      closeSync(fd);
      console.log(written);
      console.log(emptyWritten);
    `;
    const result = await compileAndRun(source, { cwd: directory });
    expect(result.stdout).toBe("5\n0\n");
    expect(result.stderr).toBe("");
    expect(readFileSync(target, "utf8")).toBe("café");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("readFileSync gets regular-file size with fstat and no lseek", () => {
  const source = 'import { readFileSync } from "fs"; readFileSync("/tmp/onde-fstat.txt", "utf8");';
  const { instructs } = compile(source);
  const code = Buffer.from(instructs.buffer.subarray(0, instructs.length));
  expect(code.includes(Buffer.from([0xb8, 0x05, 0, 0, 0]))).toBe(true);
  expect(code.includes(Buffer.from([0xb8, 0x08, 0, 0, 0]))).toBe(false);
});
