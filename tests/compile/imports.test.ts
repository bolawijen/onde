import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../node_modules/compiler";
import { IDENTIFIER_KIND_FUNCTION } from "../../node_modules/codegen/name";
import { getUint8 } from "../../node_modules/bytes/access";
import { compileModules } from "./compile";

function functionIdentifierCount(context: Awaited<ReturnType<typeof compileModules>>): number {
  const modules = context.currentParseContext?.moduleContexts ?? [];
  let count = 0;
  for (const module of modules) {
    const kinds = module.fieldKinds;
    if (kinds === undefined) continue;
    for (let index = 0; index < kinds.length; index++)
      if (getUint8(kinds, index) === IDENTIFIER_KIND_FUNCTION) count++;
  }
  return count;
}

test("lowers a namespace import to an exported module function", async () => {
  const context = await compileModules({
    "math.ts": "export function double(value: number) { return value * 2; }",
    "entry.ts": 'import * as math from "./math"; math.double(21);',
  });
  expect(functionIdentifierCount(context)).toBe(1);
  expect(context.functionReferenceIdentifiers).toEqual([]);
  expect(context.currentParseContext!.objectLayouts).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("keeps identical namespace members distinct across modules", async () => {
  const context = await compileModules({
    "first.ts": "export function api() { return 1; }",
    "second.ts": "export function api() { return 2; }",
    "entry.ts": 'import * as first from "./first"; import * as second from "./second"; first.api(); second.api();',
  });
  expect(functionIdentifierCount(context)).toBe(2);
  expect(context.functionReferenceIdentifiers).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("namespace aliases also resolve registered global APIs", async () => {
  const context = await compileModules({
    "entry.ts": 'import * as math from "Math"; math.max(3, 1);',
  });
  expect(context.warnings.size).toBe(0);
  expect(context.currentParseContext!.objectLayouts).toEqual([]);
  expect(context.modules[0]).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("resolves named import aliases through parent childIdentifiers", async () => {
  const context = await compileModules({
    "math.ts": "export function double(value: number) { return value * 2; }",
    "entry.ts": 'import { double as twice } from "./math"; twice(21);',
  });
  expect(functionIdentifierCount(context)).toBe(1);
  expect(context.functionReferenceIdentifiers).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("rejects a named import absent from the child export columns", async () => {
  await expect(compileModules({
    "math.ts": "export function double() { return 2; }",
    "entry.ts": 'import { triple as value } from "./math"; value();',
  })).rejects.toThrow('does not export "triple"');
});

test("captures a result from a named plugin API import", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-api-result-"));
  try {
    const entryPath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");
    const targetPath = join(directory, "result.txt");
    writeFileSync(entryPath, [
      'import { openSync, writeSync, closeSync } from "fs";',
      `const fd = openSync("${targetPath}", "w");`,
      'const result = writeSync(fd, "hello from onde\\n");',
      'closeSync(fd);',
    ].join("\n"));
    const context = await build(entryPath, outputPath);
    expect(context.warnings.size).toBe(0);
    expect(context.instructs.length).toBeGreaterThan(0);
    const program = Bun.spawn([outputPath], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(program.stdout).text(),
      new Response(program.stderr).text(),
      program.exited,
    ]);
    expect({ exitCode, stdout, stderr }).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    expect(readFileSync(targetPath, "utf8")).toBe("hello from onde\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
