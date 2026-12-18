import { expect, test } from "bun:test";
import { Bytes } from "../../src/bytes";
import { parse } from "../../src/parser/parse";
import {
  moduleImportAt,
  moduleImportCount,
  moduleImports,
} from "../../src/codegen/module-resolution";
import { resolveExportBinding } from "../../src/codegen/module-linking";
import { resolveModulePath } from "../../src/codegen/module-resolver";

function sourceTable(source: string) {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return parse(bytes);
}

test("module import enumeration excludes bootstrap-only imports", () => {
  const table = sourceTable(`
    import { parseTypeScriptSource } from "./parser/typescript";
    import "./plugins/index";
    import "typescript";
    import { resolveModulePathSync } from "./codegen/module-resolver";
    export * from "./codegen/module-linking";
  `);

  expect(moduleImports(table)).toEqual([
    "./codegen/module-resolver",
    "./codegen/module-linking",
  ]);
  expect(moduleImportCount(table)).toBe(2);
  expect(moduleImportAt(table, 0)).toBe("./codegen/module-resolver");
  expect(moduleImportAt(table, 1)).toBe("./codegen/module-linking");
  expect(moduleImportAt(table, 2)).toBeUndefined();
});

test("module import enumeration rejects invalid indexes", () => {
  const table = sourceTable('import "./dep";');
  expect(moduleImportAt(table, -1)).toBeUndefined();
  expect(moduleImportAt(table, 0.5)).toBeUndefined();
  expect(moduleImportAt(table, Number.NaN)).toBeUndefined();
  expect(moduleImportAt(table, Number.POSITIVE_INFINITY)).toBeUndefined();
});

test("filesystem resolver leaves bare specifiers for plugin resolution", () => {
  const candidates: string[] = [];
  const resolved = resolveModulePath(
    "/repo/src/main.ts",
    "node:fs",
    candidate => {
      candidates.push(candidate);
      return true;
    },
  );

  expect(resolved).toBeUndefined();
  expect(candidates).toEqual([]);
});

test("filesystem resolver reads candidate strings from caller-owned arrays", () => {
  const resolved = resolveModulePath(
    "/repo/src/main.ts",
    "./parser",
    candidate => candidate === "/repo/src/parser.ts",
  );
  expect(resolved).toBe("/repo/src/parser.ts");
});

test("module export aliases resolve local declarations through packed AST byte comparisons", () => {
  const table = sourceTable("const local = 1; export { local as publicName };");

  expect(resolveExportBinding(table, "publicName", table, "entry", [], [])).toEqual({
    source: table,
    localName: "local",
  });
});
