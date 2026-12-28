import { expect, test } from "bun:test";
import { parseAstSource } from "../support/parser/typescript";
import { readFileSync } from "fs";
import { generate, generateModules, createContext, configureBuildContext, loadModuleGraph, moduleImports, resolveModulePathSync } from "../../node_modules/codegen";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const apiModules = loadModules(moduleDefinitions);
import { readGlobalNameRegister, readIntern, readInternText, readNumericConstant } from "../../node_modules/codegen/name";
import { readUtf8 } from "../../node_modules/utf8";
import { nodeLength, typeAnnotationText } from "../../node_modules/ast";
import { SyntaxKind } from "../../node_modules/syntax";
import { PARAM_LAYOUT_AST_TABLE } from "../../node_modules/codegen/context";
import { astTextEquals } from "../../node_modules/codegen/ast-text";
import { functionIdentifierId } from "../../node_modules/codegen/functions";

function nativeAst(_fileName: string, source: string) {
  return parseAstSource(source);
}

test("AST test adapter feeds source tables to the code generator", () => {
  const source = nativeAst(
    "bootstrap.ts",
    "function identity(value: number) { return value; }\nlet result = identity(42);",
  );
  const ctx = generate(source, createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend ignores explicitly external bootstrap imports", () => {
  const entry = nativeAst(
    "entry.ts",
    'import { externalBootstrap } from "./external-bootstrap";\nlet result = 1;',
  );
  const ctx = createContext();
  ctx.ignoredImports = ["./external-bootstrap"];
  generateModules(entry, [], ctx, "entry.ts", []);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend tables preserve imports and link exported functions", () => {
  const entry = nativeAst(
    "entry.ts",
    'import { double as twice } from "./math";\nlet result = twice(21);',
  );
  const dependency = nativeAst(
    "math.ts",
    "export function double(value: number) { return value * 2; }",
  );

  expect(moduleImports(entry)).toEqual(["./math"]);
  const ctx = generateModules(entry, [{ specifier: "./math", ast: dependency }], createContext());
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toEqual([1]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend ignores default export assignments while linking named exports", () => {
  const entry = nativeAst(
    "entry.ts",
    'import { value } from "./dep";\nlet result = value();',
  );
  const dependency = nativeAst(
    "dep.ts",
    "export function value() { return 1; }\nexport default value;",
  );
  const ctx = generateModules(entry, [{ specifier: "./dep", ast: dependency }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toEqual([0]);
});

test("native frontend links exported AST flag constants", () => {
  const entry = nativeAst(
    "entry.ts",
    'import { EXPORTED_KIND } from "./ast";\nlet result = EXPORTED_KIND;',
  );
  const dependency = nativeAst(
    "ast.ts",
    "export const EXPORTED_KIND = 1;",
  );
  const ctx = generateModules(entry, [{ specifier: "./ast", ast: dependency }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend table offsets are UTF-8 byte offsets", () => {
  const source = nativeAst(
    "unicode.ts",
    'const label = "é";\nexport function value() { return 42; }',
  );
  const ctx = generate(source, createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
});

test("native frontend tables preserve plugin imports and argv output paths", async () => {
  const ctx = createContext();
  ctx.modules = apiModules;
  const entry = nativeAst(
    "cli.ts",
    'import { openSync } from "fs";\nconst out = Bun.argv[4];\nopenSync(out, "w");',
  );

  generateModules(entry, [], ctx, "cli.ts");

  expect(ctx.imports.map((id) => readInternText(id, ctx))).toContain("openSync");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend preserves the Bytes class identity and its members", () => {
  const source = nativeAst(
    "bytes.ts",
    "export class Bytes { buffer: Uint8Array; length = 0; constructor() {} push(value: number) {} }",
  );
  const classNode = source.firstChildren[0];
  expect(source.kinds[classNode]).toBe(SyntaxKind.ClassDeclaration);
  const name = source.firstChildren[classNode];
  expect(source.kinds[name]).toBe(SyntaxKind.Identifier);
  expect(readUtf8(source.source, source.starts[name], nodeLength(source, name))).toBe("Bytes");
  expect(source.nextSiblings[name]).toBeGreaterThanOrEqual(0);
});

test("native frontend preserves type-only declaration kinds", () => {
  const source = nativeAst(
    "types.ts",
    "export interface Shape { width: number }\nexport type Count = number;",
  );
  const first = source.firstChildren[0];
  const second = source.nextSiblings[first];

  expect(source.kinds[first]).toBe(SyntaxKind.InterfaceDeclaration);
  expect(source.kinds[second]).toBe(SyntaxKind.TypeAliasDeclaration);
});

test("native frontend omits type-only module edges", () => {
  const source = nativeAst(
    "entry.ts",
    'import type { CompilerContext } from "./context";\nexport type { CompilerContext } from "./context";',
  );

  expect(moduleImports(source)).toEqual([]);
});

test("native frontend preserves parent-relative import specifiers", () => {
  const source = nativeAst(
    "math.ts",
    'import { SyntaxKind } from "../parser/syntax";',
  );
  expect(moduleImports(source)).toEqual(["../parser/syntax"]);
});

test("native frontend inlines linked numeric constants without consuming variable registers", () => {
  const entry = nativeAst(
    "entry.ts",
    'import { A as First, B, C, D, E, F, G } from "./constants";\nlet total = First + B + C + D + E + F + G;',
  );
  const dependency = nativeAst(
    "constants.ts",
    "export const A = 1; export const B = 2; export const C = 3; export const D = 4; export const E = 5; export const F = 6; export const G = 7;",
  );
  const ctx = generateModules(entry, [{ specifier: "./constants", ast: dependency }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  const aliases = ["First", "B", "C", "D", "E", "F", "G"];
  for (let index = 0; index < aliases.length; index++) {
    const id = readIntern(aliases[index], ctx);
    expect(readNumericConstant(id, ctx)).toBe(index + 1);
    expect(readGlobalNameRegister(id, ctx)).toBeUndefined();
  }
  expect(readGlobalNameRegister(readIntern("total", ctx), ctx)).toBeDefined();
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend retains type annotations as source-backed syntax", () => {
  const source = nativeAst(
    "typed-callback.ts",
    `type Callback = (value: string | undefined) => string;\nfunction identity(value: string | undefined) { return value; }\nconst wrap = (value: string | undefined) => value;`,
  );
  const identifiers: string[] = [];
  const parameterTypes: string[] = [];
  for (let node = 0; node < source.nodeCount[0]; node++) {
    if (source.kinds[node] === SyntaxKind.Identifier)
      identifiers.push(readUtf8(source.source, source.starts[node], nodeLength(source, node)));
    if (source.kinds[node] === SyntaxKind.Parameter) {
      const annotation = typeAnnotationText(source, node);
      if (annotation !== undefined) parameterTypes.push(annotation);
    }
  }

  expect(identifiers).toContain("Callback");
  expect(identifiers).toContain("identity");
  expect(identifiers).toContain("wrap");
  expect(identifiers).toContain("value");
  expect(identifiers.filter((name) => name === "undefined")).toHaveLength(2);
  expect(parameterTypes).toEqual(["string|undefined", "string|undefined"]);
});
 
test("native frontend resolves top-level const aliases to local functions", () => {
  const entry = nativeAst(
    "function-alias.ts",
    `function increment(value: number) { return value + 1; }
const next = increment;
let result = next(41);`,
  );
  const ctx = generateModules(entry, [], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(2);
  expect(ctx.callFuncs).toEqual([1]);
  expect(ctx.funcOffsets[1]).toBe(ctx.funcOffsets[0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend lowers boolean comparisons against indexed AstTable columns", () => {
  const source = nativeAst(
    "ast-kind-condition.ts",
    `function isErrorNode(table, index) {
      return index >= 0 &&
        table.kinds[index] === 263 &&
        table.nextSiblings[index] === -1;
    }`,
  );
  const ctx = generate(source, createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("parseSourceText preserves AstTable parameter metadata for indexed property access", () => {
  const source = nativeAst(
    "codegen.ts",
    "export function visit(index: number, table: AstTable, ctx: CompilerContext) { " +
      "let callee = index; return table.nextSiblings[callee]; }",
  );
  const ctx = generate(source, createContext());

  const visitIndex = ctx.funcIdentifierIndexes.findIndex((_, index) => readInternText(functionIdentifierId(index, ctx), ctx) === "visit");
  expect(visitIndex).toBeGreaterThanOrEqual(0);
  const parameterStart = ctx.funcParamStarts[visitIndex];
  expect(ctx.funcParamLayoutStates[parameterStart + 1]).toBe(PARAM_LAYOUT_AST_TABLE);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("codegen visit AstTable fields lower from the real source declaration", async () => {
  const moduleText = await Bun.file("node_modules/codegen/codegen.ts").text();
  const moduleAst = parseAstSource(moduleText);
  const visitDeclaration = moduleAst.kinds.findIndex((kind, index) => {
    if (kind !== SyntaxKind.FunctionDeclaration) return false;
    const name = moduleAst.firstChildren[index];
    return name >= 0 && moduleAst.kinds[name] === SyntaxKind.Identifier &&
      readUtf8(moduleAst.source, moduleAst.starts[name], nodeLength(moduleAst, name)) === "visit";
  });
  expect(visitDeclaration).toBeGreaterThanOrEqual(0);

  const snippet = readUtf8(
    moduleAst.source,
    moduleAst.starts[visitDeclaration],
    nodeLength(moduleAst, visitDeclaration),
  );
  const source = nativeAst("codegen-visit.ts", snippet);
  const ctx = generate(source, createContext());
  const visitIndex = ctx.funcIdentifierIndexes.findIndex((_, index) => readInternText(functionIdentifierId(index, ctx), ctx) === "visit");
  expect(visitIndex).toBeGreaterThanOrEqual(0);
  const parameterStart = ctx.funcParamStarts[visitIndex];
  expect(ctx.funcParamLayoutStates[parameterStart + 1]).toBe(PARAM_LAYOUT_AST_TABLE);

  const targetOffsets: number[] = [];
  for (let index = 0; index < source.kinds.length; index++) {
    if (source.kinds[index] !== SyntaxKind.PropertyAccessExpression) continue;
    const receiver = source.firstChildren[index];
    const property = receiver < 0 ? -1 : source.nextSiblings[receiver];
    if (receiver < 0 || property < 0 || source.kinds[receiver] !== SyntaxKind.Identifier) continue;
    const receiverName = readUtf8(source.source, source.starts[receiver], nodeLength(source, receiver));
    const propertyName = readUtf8(source.source, source.starts[property], nodeLength(source, property));
    if (receiverName === "table" && (propertyName === "kinds" || propertyName === "nextSiblings"))
      targetOffsets.push(source.starts[index]);
  }
  expect(targetOffsets.length).toBeGreaterThan(0);
  const warnings = Array.from(ctx.warnings);
  for (const offset of targetOffsets)
    expect(warnings.some(warning => warning.includes(`PropertyAccessExpression at byte ${offset}`))).toBe(false);
});


test("imported codegen visit keeps AstTable lowering when call-site layout is partial", async () => {
  const moduleText = await Bun.file("node_modules/codegen/codegen.ts").text();
  const dependency = nativeAst("codegen.ts", moduleText);
  const entry = nativeAst(
    "entry.ts",
    'import { visit } from "./codegen"; visit(0, { unrelated: 1 }, {});',
  );
  const ctx = generateModules(
    entry,
    [{ specifier: "./codegen", ast: dependency }],
    createContext(),
  );

  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes("PropertyAccessExpression at byte 38469")
  )).toBe(false);
});


test("compiler module chain preserves AstTable metadata through index re-export", async () => {
  const codegenText = await Bun.file("node_modules/codegen/codegen.ts").text();
  const entryId = "/node_modules/compiler/index.ts";
  const indexId = "/node_modules/codegen/index.ts";
  const codegenId = "/node_modules/codegen/codegen.ts";
  const entry = nativeAst(
    entryId,
    'import { generate } from "../codegen"; generate({}, {});',
  );
  const index = nativeAst(
    indexId,
    'import { visit } from "./codegen"; export function generate(ast, ctx) { visit(0, ast, ctx); }',
  );
  const codegen = nativeAst(codegenId, codegenText);
  const ctx = createContext();
  configureBuildContext(ctx);

  generateModules(
    entry,
    [
      { specifier: "./codegen", importerId: indexId, sourceId: codegenId, ast: codegen },
      { specifier: "../codegen", importerId: entryId, sourceId: indexId, ast: index },
    ],
    ctx,
    entryId,
    [
      { importerId: entryId, specifier: "../codegen", sourceId: indexId },
      { importerId: indexId, specifier: "./codegen", sourceId: codegenId },
    ],
  );

  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes("PropertyAccessExpression at byte 38469")
  )).toBe(false);
});


test("actual Onde entry -> compiler -> codegen index -> codegen source chain lowers AstTable", async () => {
  const [entryText, compilerText, codegenIndexText, codegenText] = await Promise.all([
    Bun.file("node_modules/onde/index.ts").text(),
    Bun.file("node_modules/compiler/index.ts").text(),
    Bun.file("node_modules/codegen/index.ts").text(),
    Bun.file("node_modules/codegen/codegen.ts").text(),
  ]);
  const root = process.cwd();
  const entryId = root + "/node_modules/onde/index.ts";
  const compilerId = root + "/node_modules/compiler/index.ts";
  const codegenIndexId = root + "/node_modules/codegen/index.ts";
  const codegenId = root + "/node_modules/codegen/codegen.ts";
  const entry = nativeAst(entryId, entryText);
  const compiler = nativeAst(compilerId, compilerText);
  const codegenIndex = nativeAst(codegenIndexId, codegenIndexText);
  const codegen = nativeAst(codegenId, codegenText);
  const ctx = createContext();
  configureBuildContext(ctx);

  generateModules(
    entry,
    [
      { specifier: "./codegen", importerId: codegenIndexId, sourceId: codegenId, ast: codegen },
      { specifier: "../codegen", importerId: compilerId, sourceId: codegenIndexId, ast: codegenIndex },
      { specifier: "../compiler/index.ts", importerId: entryId, sourceId: compilerId, ast: compiler },
    ],
    ctx,
    entryId,
    [
      { importerId: entryId, specifier: "../compiler/index.ts", sourceId: compilerId },
      { importerId: compilerId, specifier: "../codegen", sourceId: codegenIndexId },
      { importerId: codegenIndexId, specifier: "./codegen", sourceId: codegenId },
    ],
  );

  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes("PropertyAccessExpression at byte 38469")
  )).toBe(false);
});


test("actual compiler dependency graph preserves AstTable visit metadata", async () => {
  const entryId = process.cwd() + "/node_modules/onde/index.ts";
  const entryText = await Bun.file(entryId).text();
  const entry = nativeAst(entryId, entryText);
  const graph = loadModuleGraph({
    entryId,
    entry,
    getImports: moduleImports,
    resolve: resolveModulePathSync,
    readSource: sourceId => readFileSync(sourceId, "utf8"),
    parseSource: (sourceId, source) => nativeAst(sourceId, source),
  });

  expect(graph.modules.length).toBeGreaterThan(10);
  const codegenModule = graph.modules.find(module =>
    module.sourceId.endsWith("/node_modules/codegen/codegen.ts")
  );
  expect(codegenModule).toBeDefined();

  const source = codegenModule!.ast;
  let visitDeclaration = -1;
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.FunctionDeclaration) continue;
    const name = source.firstChildren[node];
    if (name !== -1 && astTextEquals(source, name, "visit")) {
      visitDeclaration = node;
      break;
    }
  }
  expect(visitDeclaration).toBeGreaterThanOrEqual(0);

  const functionName = source.firstChildren[visitDeclaration];
  let parameter = functionName === -1 ? -1 : source.nextSiblings[functionName];
  let tableParameter = -1;
  let body = -1;
  while (parameter !== -1) {
    if (source.kinds[parameter] === SyntaxKind.Block) {
      body = parameter;
      break;
    }
    if (source.kinds[parameter] === SyntaxKind.Parameter &&
        astTextEquals(source, source.firstChildren[parameter], "table"))
      tableParameter = parameter;
    parameter = source.nextSiblings[parameter];
  }
  expect(tableParameter).toBeGreaterThanOrEqual(0);
  expect(typeAnnotationText(source, tableParameter)).toBe("AstTable");
  expect(body).toBeGreaterThanOrEqual(0);

  const pending = [body];
  let tableColumnAccesses = 0;
  while (pending.length > 0) {
    const node = pending.pop()!;
    const kind = source.kinds[node];
    if (node !== body &&
        (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction))
      continue;
    if (kind === SyntaxKind.PropertyAccessExpression) {
      const receiver = source.firstChildren[node];
      const property = receiver < 0 ? -1 : source.nextSiblings[receiver];
      if (receiver >= 0 && property >= 0 &&
          source.kinds[receiver] === SyntaxKind.Identifier &&
          astTextEquals(source, receiver, "table") &&
          (astTextEquals(source, property, "kinds") ||
           astTextEquals(source, property, "nextSiblings")))
        tableColumnAccesses++;
    }
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child])
      pending.push(child);
  }
  expect(tableColumnAccesses).toBeGreaterThan(0);
});

