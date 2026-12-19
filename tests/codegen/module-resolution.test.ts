import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { generateModules } from "../../node_modules/codegen";
import { createContext } from "../../node_modules/codegen/context";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { astTextEquals } from "../../node_modules/codegen/ast-text";
import { createContext } from "../../node_modules/codegen/context";
import {
  moduleImportAt,
  moduleImportCount,
  moduleImports,
  resolveLinkedSource,
} from "../../node_modules/codegen/module-resolution";
import {
  checkImports,
  resolveExportBinding,
} from "../../node_modules/codegen/module-linking";
import { resolveModulePath } from "../../node_modules/codegen/module-resolver";

function sourceTable(source: string) {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return parse(bytes);
}


function linkedModuleContext() {
  const ctx: any = createContext();
  ctx.moduleEntryId = "/src/entry.ts";
  ctx.moduleImports = [{
    importerId: "/src/entry.ts",
    specifier: "./dep",
    sourceId: "/src/dep.ts",
  }];
  return ctx;
}

function linkedDependency(ast: ReturnType<typeof sourceTable>) {
  return [{
    specifier: "./dep",
    sourceId: "/src/dep.ts",
    ast,
  }];
}

test("module linking accepts namespace members exported by the linked dependency", () => {
  const entry = sourceTable('import * as dep from "./dep"; const value = dep.value;');
  const dependency = sourceTable("export const value = 1;");
  const ctx = linkedModuleContext();

  expect(checkImports(entry, entry, linkedDependency(dependency), ctx)).toBe(true);
  expect(ctx.warningMessages).toEqual([]);
});

test("module linking rejects namespace members absent from the linked dependency", () => {
  const entry = sourceTable('import * as dep from "./dep"; const value = dep.missing;');
  const dependency = sourceTable("export const value = 1;");
  const ctx = linkedModuleContext();

  expect(checkImports(entry, entry, linkedDependency(dependency), ctx)).toBe(false);
  expect(ctx.warningMessages).toContain(
    'linked module "./dep" does not export namespace member "missing"',
  );
});

test("module linking treats type-query namespace references as type-only", () => {
  const entry = sourceTable('import * as dep from "./dep"; dep;');
  const dependency = sourceTable("export const value = 1;");
  const ctx = linkedModuleContext();

  let reference = -1;
  for (let node = 0; node < entry.kinds.length; node++) {
    if (entry.kinds[node] !== SyntaxKind.Identifier) continue;
    if (!astTextEquals(entry, node, "dep")) continue;
    const owner = entry.owners[node];
    if (owner !== -1 && entry.kinds[owner] === SyntaxKind.ExpressionStatement) {
      reference = node;
      entry.kinds[owner] = 187; // TypeQuery in the parser's SyntaxKind table.
      break;
    }
  }
  expect(reference).not.toBe(-1);

  expect(checkImports(entry, entry, linkedDependency(dependency), ctx)).toBe(true);
  expect(ctx.warningMessages).toEqual([]);
});

test("module linking still rejects namespace imports used as runtime values", () => {
  const entry = sourceTable('import * as dep from "./dep"; dep;');
  const dependency = sourceTable("export const value = 1;");
  const ctx = linkedModuleContext();

  expect(checkImports(entry, entry, linkedDependency(dependency), ctx)).toBe(false);
  expect(ctx.warningMessages).toContain(
    'linked module "./dep" uses namespace import "dep" as a value; namespace objects are unsupported',
  );
});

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


test("native lowering compares linked module record string fields", () => {
  const table = sourceTable(`
    type LinkedSource = { specifier: string; sourceId?: string; importerId?: string };
    type LinkedImport = { importerId: string; specifier: string; sourceId: string };

    export function resolveLinked(
      sourceId: string,
      specifier: string,
      dependencies: LinkedSource[],
      imports?: LinkedImport[],
    ): LinkedSource | undefined {
      if (imports === undefined) return undefined;
      for (const entry of imports) {
        if (entry.importerId !== sourceId) continue;
        if (entry.specifier !== specifier) continue;
        for (const other of imports) {
          if (other.importerId !== sourceId) continue;
          if (other.specifier !== specifier) continue;
          if (other.sourceId !== entry.sourceId) return undefined;
        }
        let resolved: LinkedSource | undefined;
        for (const dependency of dependencies) {
          if (dependency.sourceId !== entry.sourceId) continue;
          if (resolved !== undefined) return undefined;
          resolved = dependency;
        }
        return resolved;
      }
      return undefined;
    }
  `);
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native lowering supports typed string specifier suffix remapping", () => {
  const table = sourceTable(`
    export function remapJavaScriptSpecifier(specifier: string): string {
      return specifier.slice(0, -3) + ".ts";
    }
  `);
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
