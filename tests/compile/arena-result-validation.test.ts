import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileAndRun } from "../harness";

test("Arena numeric result assertion accepts the expected value and rejects a mismatch", async () => {
  const valid = await compileAndRun(`
    const result = 42;
    if (result !== 42) process.exit(1);
  `);
  const invalid = await compileAndRun(`
    const result = 41;
    if (result !== 42) process.exit(1);
  `);

  expect(valid.exitCode).toBe(0);
  expect(valid.stdout).toBe("");
  expect(valid.stderr).toBe("");
  expect(invalid.exitCode).toBe(1);
  expect(invalid.stdout).toBe("");
  expect(invalid.stderr).toBe("");
});

test("Arena boolean result assertion checks true and false exactly", async () => {
  const valid = await compileAndRun(`
    const result = 1 < 2;
    process.exit(result !== true);
  `);
  const invalid = await compileAndRun(`
    const result = 2 < 1;
    process.exit(result !== true);
  `);

  expect(valid.exitCode).toBe(0);
  expect(invalid.exitCode).toBe(1);
});

test("Arena string result validation checks exact stdout for concatenated and indexed values", async () => {
  const concatenated = await compileAndRun(`
    const left = "hello ";
    const right = "onde";
    const result = left + right;
    console.log(result);
  `);
  const indexed = await compileAndRun(`
    const word = "native";
    const result = word[0];
    console.log(result);
  `);

  expect(concatenated.exitCode).toBe(0);
  expect(concatenated.stdout).toBe("hello onde\n");
  expect(concatenated.stderr).toBe("");
  expect(indexed.exitCode).toBe(0);
  expect(indexed.stdout).toBe("n\n");
  expect(indexed.stderr).toBe("");
});


test("Arena runtime string length uses JavaScript UTF-16 code units", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-arena-string-length-"));
  const target = join(directory, "unicode.txt");
  writeFileSync(target, "café😀");
  try {
    const source = 'import { readFileSync } from "fs";\n' +
      'const result = readFileSync(' + JSON.stringify(target) + ', "utf8");\n' +
      'process.exit(result.length !== 6);';
    const result = await compileAndRun(source);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Arena runtime string result validation checks exact stdout", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-arena-string-check-"));
  const target = join(directory, "payload.txt");
  writeFileSync(target, "payload");
  try {
    const source = 'import { readFileSync } from "fs";\n' +
      'const result = readFileSync(' + JSON.stringify(target) + ', "utf8");\n' +
      'console.log(result);';
    const result = await compileAndRun(source);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("payload\n");
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
