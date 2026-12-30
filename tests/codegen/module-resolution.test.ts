import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bytes } from "../../node_modules/bytes";
import { createParseContext } from "../../node_modules/parser/parse";
import { scanModuleSpecifiers } from "../../node_modules/parser/module-specifiers";
import { resolveSelfHostModulePath } from "../../node_modules/codegen/module-resolver";

function withProject(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "onde-module-resolution-"));
  try { run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

function specifiers(source: string): string[] {
  const bytes = new Bytes(new TextEncoder().encode(source));
  return scanModuleSpecifiers(bytes, createParseContext(bytes), false);
}

test("stream parser discovers import and re-export specifiers", () => {
  expect(specifiers('import { value } from "./values"; export * from "./shared";'))
    .toEqual(["./values", "./shared"]);
});

test("module scanner keeps side-effect imports", () => {
  expect(specifiers('import "./setup"; import { value } from "./values";'))
    .toEqual(["./setup", "./values"]);
});

test("selfhost resolver accepts an explicit TypeScript path", () => withProject(root => {
  const source = join(root, "main.ts");
  const target = join(root, "values.ts");
  writeFileSync(source, "");
  writeFileSync(target, "");
  expect(resolveSelfHostModulePath(source, "./values.ts")).toBe(target);
}));

test("selfhost resolver prefers a TypeScript file over a directory index", () => withProject(root => {
  const source = join(root, "main.ts");
  const target = join(root, "values.ts");
  mkdirSync(join(root, "values"));
  writeFileSync(source, "");
  writeFileSync(target, "");
  writeFileSync(join(root, "values", "index.ts"), "");
  expect(resolveSelfHostModulePath(source, "./values")).toBe(target);
}));

test("selfhost resolver falls back to a directory index", () => withProject(root => {
  const source = join(root, "main.ts");
  const target = join(root, "values", "index.ts");
  mkdirSync(join(root, "values"));
  writeFileSync(source, "");
  writeFileSync(target, "");
  expect(resolveSelfHostModulePath(source, "./values")).toBe(target);
}));

test("selfhost resolver leaves bare and unsupported specifiers unresolved", () => withProject(root => {
  const source = join(root, "main.ts");
  writeFileSync(source, "");
  expect(resolveSelfHostModulePath(source, "console")).toBeUndefined();
  expect(resolveSelfHostModulePath(source, "./values.js")).toBeUndefined();
  expect(resolveSelfHostModulePath(source, "./values.tsx")).toBeUndefined();
}));
