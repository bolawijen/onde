import { expect, test } from "bun:test";
import { parseSourceText } from "../../node_modules/parser/source";
import { generate, generateModules, createContext, configureBuildContext, moduleImports, moduleImportCount, moduleImportAt, resolveModulePathSync } from "../../node_modules/codegen";
import { loadModules } from "../../node_modules/compiler/plugin";
import { modules as apiModules } from "../../node_modules/global/index";
import { readIntern, readInternText } from "../../node_modules/codegen/name";
import { readUtf8 } from "../../node_modules/utf8";
import { nodeLength } from "../../node_modules/ast";
import { SyntaxKind } from "../../node_modules/syntax";
import { PARAM_LAYOUT_AST_TABLE } from "../../node_modules/codegen/context";
import { astTextEquals } from "../../node_modules/codegen/ast-text";
import { functionIdentifierId } from "../../node_modules/codegen/functions";

function nativeAst(_fileName: string, source: string) {
  return parseSourceText(source);
}

test("native parser AST feeds the native code generator", () => {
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
    'import { AST_FLAG_EXPORTED } from "./ast";\nlet result = AST_FLAG_EXPORTED;',
  );
  const dependency = nativeAst(
    "ast.ts",
    "export const AST_FLAG_EXPORTED = 1;",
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
  ctx.modules = loadModules(apiModules);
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

test("native frontend retains only the Bytes class identity needed by compiler", () => {
  const source = nativeAst(
    "bytes.ts",
    "export class Bytes { buffer: Uint8Array; length = 0; constructor() {} push(value: number) {} }",
  );
  const classNode = source.firstChildren[0];
  expect(source.kinds[classNode]).toBe(SyntaxKind.ClassDeclaration);
  const name = source.firstChildren[classNode];
  expect(source.kinds[name]).toBe(SyntaxKind.Identifier);
  expect(source.nextSiblings[name]).toBe(-1);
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
  expect(ctx.vars.length).toBe(1);
  expect(ctx.constantIds.length).toBe(8);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native frontend omits nested type nodes from runtime AST tables", () => {
  const source = nativeAst(
    "typed-callback.ts",
    `type Callback = (value: string | undefined) => string;\nfunction identity(value: string | undefined) { return value; }\nconst wrap = (value: string | undefined) => value;`,
  );
  const identifiers: string[] = [];
  for (let node = 0; node < source.nodeCount; node++) {
    if (source.kinds[node] !== SyntaxKind.Identifier) continue;
    identifiers.push(readUtf8(source.source, source.starts[node], nodeLength(source, node)));
  }

  expect(identifiers).toContain("Callback");
  expect(identifiers).toContain("identity");
  expect(identifiers).toContain("wrap");
  expect(identifiers).toContain("value");
  expect(identifiers).not.toContain("undefined");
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
  const moduleAst = parseSourceText(moduleText);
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
  const modules = [];
  const imports = [];
  const loadedIds = [entryId];
  const stackSources = [entryId];
  const stackAsts = [entry];
  const stackIndexes = [0];

  while (stackSources.length > 0) {
    const depth = stackSources.length - 1;
    const sourceId = stackSources[depth];
    const sourceAst = stackAsts[depth];
    const next = stackIndexes[depth];
    if (next >= moduleImportCount(sourceAst)) {
      stackSources.pop();
      stackAsts.pop();
      stackIndexes.pop();
      continue;
    }
    const specifier = moduleImportAt(sourceAst, next);
    stackIndexes[depth] = next + 1;
    if (specifier === undefined) continue;
    const targetId = resolveModulePathSync(sourceId, specifier);
    let edgeIndex = -1;
    for (let i = 0; i < imports.length; i++) {
      if (imports[i].importerId === sourceId && imports[i].specifier === specifier) {
        edgeIndex = i;
        break;
      }
    }
    if (edgeIndex !== -1) continue;
    if (targetId === undefined) continue;
    imports.push({ importerId: sourceId, specifier, sourceId: targetId });
    let isLoaded = false;
    for (let i = 0; i < loadedIds.length; i++) {
      if (loadedIds[i] === targetId) { isLoaded = true; break; }
    }
    if (isLoaded) continue;

    const text = await Bun.file(targetId).text();
    let ast;
    try {
      ast = nativeAst(targetId, text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`native frontend failed to parse ${targetId}: ${message}`);
    }
    loadedIds.push(targetId);
    modules.push({ specifier, sourceId: targetId, ast });
    stackSources.push(targetId);
    stackAsts.push(ast);
    stackIndexes.push(0);
  }

  const ctx = createContext();
  ctx.modules = loadModules(apiModules);
  configureBuildContext(ctx);
  generateModules(entry, modules, ctx, entryId, imports);

  expect(modules.length).toBeGreaterThan(10);
  const codegenModule = modules.find(module => module.sourceId.endsWith("/node_modules/codegen/codegen.ts"));
  expect(codegenModule).toBeDefined();

  const visitIndices = ctx.funcIdentifierIndexes.map((_, index) => index).filter(index =>
    readInternText(functionIdentifierId(index, ctx), ctx) === "visit" &&
    ctx.funcSources[index]?.source.length === codegenModule?.ast.source.length
  );
  if (visitIndices.length < 2) {
    const diagnostics = Array.from(ctx.warnings)
      .filter(warning => warning.includes("recursion limit") || warning.includes("cannot be lowered"))
      .slice(0, 20);
    throw new Error(`expected both codegen visit functions, found ${visitIndices.length}; diagnostics: ${diagnostics.join(" | ")}`);
  }
  expect(visitIndices.length).toBeGreaterThanOrEqual(2);

  const codegenVisitIndex = visitIndices.find(index =>
    ctx.funcOwnerSources[index] === ctx.funcSources[index]
  );
  expect(codegenVisitIndex).toBeDefined();
  const aliasVisitIndex = visitIndices.find(index =>
    ctx.funcOwnerSources[index] !== ctx.funcSources[index]
  );
  expect(aliasVisitIndex).toBeDefined();

  const visitIndicesToCheck = [codegenVisitIndex as number, aliasVisitIndex as number];
  for (const visitIndex of visitIndicesToCheck) {
    const parameterStart = ctx.funcParamStarts[visitIndex];
    expect(readInternText(ctx.funcParamNames[parameterStart + 1], ctx)).toBe("table");
    expect(ctx.funcParamLayoutStates[parameterStart + 1]).toBe(PARAM_LAYOUT_AST_TABLE);

    ctx.activeFunction = visitIndex;
    const codegenSource = ctx.funcSources[visitIndex];
    const declaration = ctx.funcStmts[visitIndex] ?? -1;
    expect(declaration).toBeGreaterThanOrEqual(0);

    // Find AstTable field accesses structurally inside this visit declaration.
    // Diagnostic byte offsets are deliberately not used: warning offsets can
    // refer to a different aliased source instance in the full module graph.
    const pending = [declaration];
    let tableColumnAccesses = 0;
    while (pending.length > 0) {
      const node = pending.pop()!;
      const kind = codegenSource.kinds[node];
      if (node !== declaration &&
          (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction))
        continue;

      if (kind === SyntaxKind.PropertyAccessExpression) {
        const receiver = codegenSource.firstChildren[node];
        const property = receiver < 0 ? -1 : codegenSource.nextSiblings[receiver];
        if (receiver >= 0 && property >= 0 &&
            codegenSource.kinds[receiver] === SyntaxKind.Identifier &&
            astTextEquals(codegenSource, receiver, "table") &&
            (astTextEquals(codegenSource, property, "kinds") ||
             astTextEquals(codegenSource, property, "nextSiblings"))) {
          tableColumnAccesses++;
        }
      }

      for (let child = codegenSource.firstChildren[node]; child !== -1; child = codegenSource.nextSiblings[child])
        pending.push(child);
    }
    expect(tableColumnAccesses).toBeGreaterThan(0);
  }
});

