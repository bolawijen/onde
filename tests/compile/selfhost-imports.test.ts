import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../node_modules/compiler";
import { IDENTIFIER_KIND_FUNCTION } from "../../node_modules/codegen/name";

test("selfhost lowers a namespace import to an exported module function", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-namespace-"));
  try {
    const dependencyPath = join(directory, "math.ts");
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");

    writeFileSync(
      dependencyPath,
      "export function double(value: number) { return value * 2; }",
    );
    writeFileSync(
      entryPath,
      'import * as math from "./math"; math.double(21);',
    );

    const context = await build(entryPath, outputPath);
    const functions = context.identifierKinds.filter(
      (kind) => kind === IDENTIFIER_KIND_FUNCTION,
    );

    expect(functions).toHaveLength(1);
    expect(context.functionReferenceIdentifiers).toEqual([]);
    expect(context.objectLayouts).toEqual([]);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost keeps identical namespace members distinct across modules", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-namespace-"));
  try {
    const firstPath = join(directory, "first.ts");
    const secondPath = join(directory, "second.ts");
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");

    writeFileSync(firstPath, "export function api() { return 1; }");
    writeFileSync(secondPath, "export function api() { return 2; }");
    writeFileSync(
      entryPath,
      'import * as first from "./first"; import * as second from "./second"; first.api(); second.api();',
    );

    const context = await build(entryPath, outputPath);
    const functions = context.identifierKinds.filter(
      (kind) => kind === IDENTIFIER_KIND_FUNCTION,
    );

    expect(functions).toHaveLength(2);
    expect(context.functionReferenceIdentifiers).toEqual([]);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost namespace aliases also resolve registered global APIs", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-namespace-"));
  try {
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");
    writeFileSync(
      entryPath,
      'import * as math from "Math"; math.max(3, 1);',
    );

    const context = await build(entryPath, outputPath);
    expect(context.warnings.size).toBe(0);
    expect(context.objectLayouts).toEqual([]);
    expect(context.modules[0]).toEqual([]);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost resolves named import aliases through parent childIdentifiers", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-named-import-"));
  try {
    const dependencyPath = join(directory, "math.ts");
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");

    writeFileSync(
      dependencyPath,
      "export function double(value: number) { return value * 2; }",
    );
    writeFileSync(
      entryPath,
      'import { double as twice } from "./math"; twice(21);',
    );

    const context = await build(entryPath, outputPath);
    const functions = context.identifierKinds.filter(
      (kind) => kind === IDENTIFIER_KIND_FUNCTION,
    );

    expect(functions).toHaveLength(1);
    expect(context.functionReferenceIdentifiers).toEqual([]);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost rejects a named import absent from the child export columns", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-missing-export-"));
  try {
    const dependencyPath = join(directory, "math.ts");
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");

    writeFileSync(dependencyPath, "export function double() { return 2; }");
    writeFileSync(entryPath, 'import { triple as value } from "./math"; value();');

    await expect(build(entryPath, outputPath)).rejects.toThrow(
      'does not export "triple"',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test("selfhost captures a result from a named plugin API import", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-api-result-"));
  try {
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");
    const targetPath = join(directory, "result.txt");
    writeFileSync(
      entryPath,
      [
        'import { openSync, writeSync, closeSync } from "fs";',
        `const fd = openSync("${targetPath}", "w");`,
        'const result = writeSync(fd, "hello from onde\\n");',
        'console.log(result);',
        'closeSync(fd);',
      ].join("\n"),
    );

    const context = await build(entryPath, outputPath);
    expect(context.warnings.size).toBe(0);
    expect(context.instructs.length).toBeGreaterThan(0);

    const program = Bun.spawn([outputPath], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(program.stdout).text(),
      new Response(program.stderr).text(),
      program.exited,
    ]);
    expect({ exitCode, stdout, stderr }).toEqual({ exitCode: 0, stdout: "16\\n", stderr: "" });
    expect(readFileSync(targetPath, "utf8")).toBe("hello from onde\\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
