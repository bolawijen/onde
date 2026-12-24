import { createAstTable, nodeParent } from "../../node_modules/ast";
import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { parse, parseInto } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { astTextEquals } from "../../node_modules/codegen/ast-text";
import { createContext, namespaceConstant } from "../../node_modules/codegen/context";
import { readNumericConstant, writeIntern } from "../../node_modules/codegen/name";
import { generateModules } from "../../node_modules/codegen";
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
import { resolveModulePath, resolveSelfHostModulePath } from "../../node_modules/codegen/module-resolver";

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

test("module namespace constants distinguish same aliases in separate source files", () => {
  const ctx = createContext();
  const namespaceId = writeIntern("dep", ctx);
  const memberId = writeIntern("value", ctx);
  ctx.namespaceConstantIds.push(namespaceId, namespaceId);
  ctx.namespaceConstantOwners.push("/src/first.ts", "/src/second.ts");
  ctx.namespaceConstantStarts.push(0, 1);
  ctx.namespaceConstantCounts.push(1, 1);
  ctx.namespaceConstantMemberIds.push(memberId, memberId);
  ctx.namespaceConstantValueIds.push(101, 202);

  expect(namespaceConstant(namespaceId, memberId, ctx, "/src/first.ts")).toBe(101);
  expect(namespaceConstant(namespaceId, memberId, ctx, "/src/second.ts")).toBe(202);
  expect(namespaceConstant(namespaceId, memberId, ctx, "/src/missing.ts")).toBeUndefined();
});

test("module linking resolves exported namespace numeric constants", () => {
  const entry = sourceTable('import * as elf from "./dep"; const offset = elf.ELF_CODE_OFFSET;');
  const dependency = sourceTable("export const ELF_CODE_OFFSET = 0xe8;");
  const ctx = linkedModuleContext();

  generateModules(entry, linkedDependency(dependency), ctx, "/src/entry.ts", ctx.moduleImports);
  const constant = namespaceConstant(writeIntern("elf", ctx), writeIntern("ELF_CODE_OFFSET", ctx), ctx, "/src/entry.ts");
  expect(constant).toBeDefined();
  expect(readNumericConstant(constant!, ctx)).toBe(0xe8);
});

test("module linking resolves aliased exported namespace numeric constants", () => {
  const entry = sourceTable('import * as elf from "./dep"; const offset = elf.PUBLIC_OFFSET;');
  const dependency = sourceTable("const localOffset = 0x1000; export { localOffset as PUBLIC_OFFSET };");
  const ctx = linkedModuleContext();

  generateModules(entry, linkedDependency(dependency), ctx, "/src/entry.ts", ctx.moduleImports);
  const constant = namespaceConstant(writeIntern("elf", ctx), writeIntern("PUBLIC_OFFSET", ctx), ctx, "/src/entry.ts");
  expect(constant).toBeDefined();
  expect(readNumericConstant(constant!, ctx)).toBe(0x1000);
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
    const owner = nodeParent(entry, node);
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

test("module import enumeration retains the global registry dependency", () => {
  const table = sourceTable(`
    import { parseTypeScriptSource } from "./parser/typescript";
    import "../global/index";
    import "typescript";
    import { resolveModulePathSync } from "./codegen/module-resolver";
    export * from "./codegen/module-linking";
  `);

  expect(moduleImports(table)).toEqual([
    "../global/index",
    "./codegen/module-resolver",
    "./codegen/module-linking",
  ]);
  expect(moduleImportCount(table)).toBe(3);
  expect(moduleImportAt(table, 0)).toBe("../global/index");
  expect(moduleImportAt(table, 1)).toBe("./codegen/module-resolver");
  expect(moduleImportAt(table, 2)).toBe("./codegen/module-linking");
  expect(moduleImportAt(table, 3)).toBeUndefined();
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

test("self-host filesystem resolver accepts explicit .ts specifiers only", () => {
  const checked: string[] = [];
  const resolved = resolveSelfHostModulePath("/repo/src/main.ts", "./model.ts", candidate => {
    checked.push(candidate);
    return candidate === "/repo/src/model.ts";
  });

  expect(resolved).toBe("/repo/src/model.ts");
  expect(checked).toEqual(["/repo/src/model.ts"]);
});

test("self-host filesystem resolver tries only .ts and index.ts for extensionless specifiers", () => {
  const checked: string[] = [];
  const resolved = resolveSelfHostModulePath("/repo/src/main.ts", "./model", candidate => {
    checked.push(candidate);
    return candidate === "/repo/src/model/index.ts";
  });

  expect(resolved).toBe("/repo/src/model/index.ts");
  expect(checked).toEqual([
    "/repo/src/model.ts",
    "/repo/src/model/index.ts",
  ]);
});

for (const extension of [".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"]) {
  test(`self-host filesystem resolver rejects ${extension} specifiers for plugin handling`, () => {
    const checked: string[] = [];
    const resolved = resolveSelfHostModulePath("/repo/src/main.ts", `./model${extension}`, candidate => {
      checked.push(candidate);
      return true;
    });

    expect(resolved).toBeUndefined();
    expect(checked).toEqual([]);
  });
}

for (const importerExtension of [".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"]) {
  test(`self-host filesystem resolver rejects ${importerExtension} importers`, () => {
    const checked: string[] = [];
    const resolved = resolveSelfHostModulePath(`/repo/src/main${importerExtension}`, "./model.ts", candidate => {
      checked.push(candidate);
      return true;
    });

    expect(resolved).toBeUndefined();
    expect(checked).toEqual([]);
  });
}

test("module export aliases resolve local declarations through packed AST byte comparisons", () => {
  const table = sourceTable("const local = 1; export { local as publicName };");

  expect(resolveExportBinding(table, "publicName", table, "entry", [], [])).toEqual({
    source: table,
    localName: "local",
  });
});


test("module import discovery follows global file roots independently", () => {
  const source = new Bytes(0);
  source.writeUtf8('import { first } from "./first";\n');
  const secondStart = source.length;
  source.writeUtf8('import { second } from "./second";\nimport "./side";\n');
  const arena = createAstTable(source);
  const first = parseInto(arena, 0, secondStart);
  const second = parseInto(arena, secondStart, source.length);
  expect(moduleImports(arena, first)).toEqual(["./first"]);
  expect(moduleImports(arena, second)).toEqual(["./second", "./side"]);
  expect(moduleImportCount(arena, second)).toBe(2);
  expect(moduleImportAt(arena, 1, second)).toBe("./side");
});
