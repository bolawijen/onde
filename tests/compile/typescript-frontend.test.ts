import { expect, test } from "bun:test";
import { parseTypeScriptSource, typeScriptAstTable } from "../support/parser/typescript";
import { generate, generateModules, createContext, moduleImports } from "../../node_modules/codegen";
import { readIntern, readInternText } from "../../node_modules/codegen/name";
import { readUtf8 } from "../../node_modules/utf8";
import { nodeLength, nodeParent } from "../../node_modules/ast";
import { SyntaxKind } from "../../node_modules/syntax";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const apiModules = loadModules(moduleDefinitions);

test("TypeScript frontend normalizes nodes before shared packed-AST codegen", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "bootstrap.ts",
    "function identity(value: number) { return value; }\nlet result = identity(42);",
  ) as import("typescript").SourceFile);
  const ctx = generate(source, createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend ignores explicitly external bootstrap imports", () => {
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "entry.ts",
    'import { parseTypeScriptSource } from "./parser/typescript";\nlet result = 1;',
  ) as import("typescript").SourceFile);
  const ctx = createContext();
  ctx.ignoredImports = ["./parser/typescript"];
  generateModules(entry, [], ctx, "entry.ts", []);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend tables preserve imports and link exported functions", () => {
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "entry.ts",
    'import { double as twice } from "./math";\nlet result = twice(21);',
  ) as import("typescript").SourceFile);
  const dependency = typeScriptAstTable(parseTypeScriptSource(
    "math.ts",
    "export function double(value: number) { return value * 2; }",
  ) as import("typescript").SourceFile);

  expect(moduleImports(entry)).toEqual(["./math"]);
  const ctx = generateModules(entry, [{ specifier: "./math", ast: dependency }], createContext());
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toEqual([1]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend ignores default export assignments while linking named exports", () => {
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "entry.ts",
    'import { value } from "./dep";\nlet result = value();',
  ) as import("typescript").SourceFile);
  const dependency = typeScriptAstTable(parseTypeScriptSource(
    "dep.ts",
    "export function value() { return 1; }\nexport default value;",
  ) as import("typescript").SourceFile);
  const ctx = generateModules(entry, [{ specifier: "./dep", ast: dependency }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toEqual([0]);
});

test("TypeScript frontend links exported AST flag constants", () => {
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "entry.ts",
    'import { EXPORTED_KIND } from "./ast";\nlet result = EXPORTED_KIND;',
  ) as import("typescript").SourceFile);
  const dependency = typeScriptAstTable(parseTypeScriptSource(
    "ast.ts",
    "export const EXPORTED_KIND = 1;",
  ) as import("typescript").SourceFile);
  const ctx = generateModules(entry, [{ specifier: "./ast", ast: dependency }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend table offsets are UTF-8 byte offsets", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "unicode.ts",
    'const label = "é";\nexport function value() { return 42; }',
  ) as import("typescript").SourceFile);
  const ctx = generate(source, createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
});

test("TypeScript frontend tables preserve plugin imports and argv output paths", async () => {
  const ctx = createContext();
  ctx.modules = apiModules;
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "cli.ts",
    'import { openSync } from "fs";\nconst out = Bun.argv[4];\nopenSync(out, "w");',
  ) as import("typescript").SourceFile);

  generateModules(entry, [], ctx, "cli.ts");

  expect(ctx.imports.map((id) => readInternText(id, ctx))).toContain("openSync");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend keeps class declarations as top-level class nodes", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "bytes.ts",
    "export class Bytes { buffer: Uint8Array; length = 0; constructor() {} push(value: number) {} }",
  ) as import("typescript").SourceFile);
  const classNode = source.firstChildren[0];
  expect(source.kinds[classNode]).toBe(SyntaxKind.ClassDeclaration);
  const members: number[] = [];
  for (let child = source.firstChildren[classNode]; child !== -1; child = source.nextSiblings[child])
    members.push(source.kinds[child]);
  expect(members).toContain(SyntaxKind.PropertyDeclaration);
  expect(members).toContain(SyntaxKind.Constructor);
  expect(members).toContain(SyntaxKind.MethodDeclaration);
});

test("TypeScript frontend preserves type-only declaration kinds", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "types.ts",
    "export interface Shape { width: number }\nexport type Count = number;",
  ) as import("typescript").SourceFile);
  const first = source.firstChildren[0];
  const second = source.nextSiblings[first];

  expect(source.kinds[first]).toBe(SyntaxKind.InterfaceDeclaration);
  expect(source.kinds[second]).toBe(SyntaxKind.TypeAliasDeclaration);
});

test("TypeScript frontend omits type-only module edges", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "entry.ts",
    'import type { CompilerContext } from "./context";\nexport type { CompilerContext } from "./context";',
  ) as import("typescript").SourceFile);

  expect(moduleImports(source)).toEqual([]);
});

test("TypeScript frontend preserves parent-relative import specifiers", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "math.ts",
    'import { SyntaxKind } from "../parser/syntax";',
  ) as import("typescript").SourceFile);
  expect(moduleImports(source)).toEqual(["../parser/syntax"]);
});

test("TypeScript frontend inlines linked numeric constants without consuming variable registers", () => {
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "entry.ts",
    'import { A as First, B, C, D, E, F, G } from "./constants";\nlet total = First + B + C + D + E + F + G;',
  ) as import("typescript").SourceFile);
  const dependency = typeScriptAstTable(parseTypeScriptSource(
    "constants.ts",
    "export const A = 1; export const B = 2; export const C = 3; export const D = 4; export const E = 5; export const F = 6; export const G = 7;",
  ) as import("typescript").SourceFile);
  const ctx = generateModules(entry, [{ specifier: "./constants", ast: dependency }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifierModifiers.filter(kind => kind !== SyntaxKind.ConstKeyword)).toHaveLength(1);
  const numericConstants = ctx.identifierModifiers.reduce(
    (count, modifier, index) =>
      count + (modifier === SyntaxKind.ConstKeyword && ctx.identifierValues[index] !== -1 ? 1 : 0),
    0,
  );
  expect(numericConstants).toBe(8);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend keeps nested type tokens in source-backed annotation nodes", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "typed-callback.ts",
    `type Callback = (value: string | undefined) => string;\nfunction identity(value: string | undefined) { return value; }\nconst wrap = (value: string | undefined) => value;`,
  ) as import("typescript").SourceFile);
  const identifiers: string[] = [];
  const typeIdentifiers: string[] = [];
  for (let node = 0; node < source.nodeCount; node++) {
    if (source.kinds[node] !== SyntaxKind.Identifier) continue;
    const name = readUtf8(source.source, source.starts[node], nodeLength(source, node));
    let parent = nodeParent(source, node);
    let typeOnly = false;
    while (parent !== -1) {
      if (source.kinds[parent] === SyntaxKind.TypeReference) {
        typeOnly = true;
        break;
      }
      parent = nodeParent(source, parent);
    }
    (typeOnly ? typeIdentifiers : identifiers).push(name);
  }

  expect(identifiers).toContain("Callback");
  expect(identifiers).toContain("identity");
  expect(identifiers).toContain("wrap");
  expect(identifiers).toContain("value");
  expect(identifiers).not.toContain("undefined");
  expect(typeIdentifiers.filter(name => name === "undefined")).toHaveLength(2);
});
 
test("TypeScript frontend resolves top-level const aliases to local functions", () => {
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "function-alias.ts",
    `function increment(value: number) { return value + 1; }
const next = increment;
let result = next(41);`,
  ) as import("typescript").SourceFile);
  const ctx = generateModules(entry, [], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(2);
  expect(ctx.callFuncs).toEqual([1]);
  expect(ctx.funcOffsets[1]).toBe(ctx.funcOffsets[0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
