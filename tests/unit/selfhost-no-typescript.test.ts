import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sourceRoot = join(projectRoot, "node_modules");
const vendoredCompilerRoot = join(projectRoot, "stage0", "compiler");
const imports = /(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(?:[cm]?js|tsx?)$/.test(entry.name)) files.push(path);
  }
  return files;
}

function isForbiddenImport(specifier: string, sourcePath: string): boolean {
  if (specifier === "typescript" || specifier.startsWith("typescript/")) return true;
  if (!specifier.startsWith(".")) return false;
  const target = resolve(dirname(sourcePath), specifier);
  return target === vendoredCompilerRoot || target.startsWith(vendoredCompilerRoot + sep);
}

test("selfhost source does not import the TypeScript compiler", () => {
  const files = [...sourceFiles(sourceRoot), join(projectRoot, "bin", "onde")];
  const violations: string[] = [];
  for (const path of files) {
    const source = readFileSync(path, "utf8");
    for (const match of source.matchAll(imports)) {
      const specifier = match[1];
      if (isForbiddenImport(specifier, path))
        violations.push(path.slice(projectRoot.length + 1) + ": " + specifier);
    }
  }
  expect(violations).toEqual([]);
});

test("package manifest does not depend on the TypeScript package", () => {
  const manifest = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
  const sections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const dependencies = sections.flatMap(section => Object.keys(manifest[section] ?? {}));
  expect(dependencies.filter(name => name === "typescript" || name.startsWith("typescript/"))).toEqual([]);
});
