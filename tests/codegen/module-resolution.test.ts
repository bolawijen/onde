import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { parse } from "../../node_modules/parser/parse";
import {
  moduleImportAt,
  moduleImportCount,
  moduleImports,
  resolveLinkedSource,
} from "../../node_modules/codegen/module-resolution";
import { resolveExportBinding } from "../../node_modules/codegen/module-linking";
import { resolveModulePath } from "../../node_modules/codegen/module-resolver";

function sourceTable(source: string) {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return parse(bytes);
}

test("module import enumeration excludes bootstrap-only imports", () => {
  const table = sourceTable(`
    import { parseTypeScriptSource } from "./parser/typescript";
    import "../global/index";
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

test("module resolver accepts one legacy importer-scoped dependency", () => {
  const dependency = sourceTable("export const value = 1;");
  const resolved = resolveLinkedSource("/src/entry.ts", "./value", [
    { specifier: "./value", importerId: "/src/entry.ts", ast: dependency },
  ]);
  expect(resolved?.ast).toBe(dependency);
});

test("module resolver rejects ambiguous legacy importer-scoped dependencies", () => {
  const first = sourceTable("export const first = 1;");
  const second = sourceTable("export const second = 2;");
  const resolved = resolveLinkedSource("/src/entry.ts", "./value", [
    { specifier: "./value", importerId: "/src/entry.ts", ast: first },
    { specifier: "./value", importerId: "/src/entry.ts", ast: second },
  ]);
  expect(resolved).toBeUndefined();
});

test("module import enumeration rejects invalid indexes", () => {
  const table = sourceTable('import "./dep";');
  expect(moduleImportAt(table, -1)).toBeUndefined();
  expect(moduleImportAt(table, 0.5)).toBeUndefined();
  expect(moduleImportAt(table, Number.NaN)).toBeUndefined();
  expect(moduleImportAt(table, Number.POSITIVE_INFINITY)).toBeUndefined();
});

test("filesystem resolver reads candidate strings from caller-owned arrays", () => {
  const resolved = resolveModulePath(
    "/repo/src/main.ts",
    "../node_modules/parser",
    candidate => candidate === "/repo/node_modules/parser/index.ts",
  );
  expect(resolved).toBe("/repo/node_modules/parser/index.ts");
});

test("module export aliases resolve local declarations through packed AST byte comparisons", () => {
  const table = sourceTable("const local = 1; export { local as publicName };");

  expect(resolveExportBinding(table, "publicName", table, "entry", [], [])).toEqual({
    source: table,
    localName: "local",
  });
});
