import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSelfHostModulePath } from "../../node_modules/codegen/module-resolver";

function withProject(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "onde-module-lowering-"));
  try { run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test("selfhost module resolution selects a relative TypeScript source", () => withProject(root => {
  const source = join(root, "main.ts");
  const target = join(root, "helper.ts");
  writeFileSync(source, "");
  writeFileSync(target, "");
  expect(resolveSelfHostModulePath(source, "./helper")).toBe(target);
}));

test("selfhost module resolution selects a directory index when no file exists", () => withProject(root => {
  const source = join(root, "main.ts");
  const target = join(root, "pkg", "index.ts");
  mkdirSync(join(root, "pkg"));
  writeFileSync(source, "");
  writeFileSync(target, "");
  expect(resolveSelfHostModulePath(source, "./pkg")).toBe(target);
}));

test("selfhost module resolution rejects non-relative package names", () => withProject(root => {
  const source = join(root, "main.ts");
  writeFileSync(source, "");
  expect(resolveSelfHostModulePath(source, "onde")).toBeUndefined();
}));
