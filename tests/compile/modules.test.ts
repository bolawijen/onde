import { expect, test } from "bun:test";
import { generate, generateModules, moduleImports, resolveLinkedSource } from "../../node_modules/codegen";
import { visit } from "../../node_modules/codegen/codegen";
import { configureBuildContext, createContext, PARAM_LAYOUT_AST_TABLE, type OndeFunction, type PluginModuleTable } from "../../node_modules/codegen/context";
import { loadModules } from "../../node_modules/compiler/plugin";
import { call as bigInt } from "../../node_modules/global/BigInt";
import { parse } from "../harness";

import { resolveModulePath } from "../../node_modules/codegen/module-resolver";
import { checkImports, exportsFor, importInfo, resolveExportBinding, sourceIdFor } from "../../node_modules/codegen/module-linking";
import { exportedLocalName, exportedNames } from "../../node_modules/codegen/module-symbols";
import { loadModuleGraph } from "../../node_modules/codegen/module-graph";
import { parseAstBytes, parseAstSource, parseTypeScriptSource, typeScriptAstTable } from "../support/parser/typescript";
import { SyntaxKind } from "../../node_modules/syntax";
import { moduleDefinitions as globalModuleDefinitions } from "../../node_modules/global/index";
import { functionIdentifierId } from "../../node_modules/codegen/functions";
import { collectFunctions, funcIndexInSourceById } from "../../node_modules/ast/functions";
import { astInternId } from "../../node_modules/codegen/ast-text";
import { readGlobalNameOffset, readGlobalNameRegister, readIntern, readNumericConstant } from "../../node_modules/codegen/name";
import { Bytes } from "../../node_modules/bytes";

const globalModules = loadModules(globalModuleDefinitions);

test("function lookup uses the canonical name for a separately parsed module view", () => {
  const owner = parse("function visitModuleGraph() {}");
  const view = parse("visitModuleGraph();");
  const ctx = createContext();

  collectFunctions(owner, ctx);
  ctx.moduleSources.push(owner);
  ctx.moduleSourceNames.push("/src/module-graph.ts");
  ctx.currentSourceFileName = "/src/module-graph.ts";

  const statement = view.firstChildren[0];
  const expression = view.firstChildren[statement];
  const callee = view.firstChildren[expression];
  const id = astInternId(view, callee, ctx);

  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(functionIdentifierId(0, ctx)).toBe(id);
  expect(ctx.funcOwnerSources[0]).toBe(owner);
  expect(view.source.buffer).not.toBe(owner.source.buffer);
  expect(funcIndexInSourceById(id, view, ctx)).toBe(0);
});

function pluginModuleTable(
  specifier: string,
  memberNames: string[],
  memberFunctions: ((argList: number, ctx: any) => any)[],
): PluginModuleTable {
  return [[specifier], ["object"], [0], [memberNames.length], memberNames, memberFunctions];
}

function parseNativeSource(source: string) {
  return parseAstSource(source);
}


test("legacy module records are flattened into SoA registry columns", () => {
  const read: OndeFunction = (args, ctx) => args + ctx.flags;
  const write: OndeFunction = (args, ctx) => args - ctx.flags;
  const result = loadModules([
    ["first", "object", ["read", "write"], [read, write]],
    ["second", "function", ["call"], [write]],
  ]);

  expect(result[0]).toEqual(["first", "second"]);
  expect(result[1]).toEqual(["object", "function"]);
  expect(result[2]).toEqual([0, 2]);
  expect(result[3]).toEqual([2, 1]);
  expect(result[4]).toEqual(["read", "write", "call"]);
  expect(result[5]).toEqual([read, write, write]);
});

test("legacy module adapter rejects mismatched member and handler counts", () => {
  expect(() => loadModules([
    ["broken", "object", ["read"], []],
  ])).toThrow('API module "broken" has mismatched member specs');
});


test("Math global namespace exposes max and min API handlers", () => {
  const mathIndex = globalModules[0].indexOf("Math");
  expect(mathIndex).not.toBe(-1);
  expect(globalModules[1][mathIndex]).toBe("object");
  const memberStart = globalModules[2][mathIndex];
  const memberCount = globalModules[3][mathIndex];
  expect(globalModules[4].slice(memberStart, memberStart + memberCount)).toEqual(["max", "min"]);
  expect(globalModules[5].slice(memberStart, memberStart + memberCount)).toHaveLength(2);
});

test("Math.min resolves through the registered global API module", () => {
  const ctx = createContext();
  ctx.modules = globalModules;
  const result = generateModules(parseNativeSource("const answer = Math.min(3, 1);"), [], ctx);
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
test("String.charCodeAt resolves for typed runtime string parameters", () => {
  const ctx = createContext();
  ctx.modules = globalModules;
  const result = generateModules(parseNativeSource(
    "function wordEquals(text: string, index: number) { return text.charCodeAt(index); }",
  ), [], ctx);
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
test("Math.max resolves through the registered global API module", () => {
  const ctx = createContext();
  ctx.modules = globalModules;
  const result = generateModules(parseNativeSource("const answer = Math.max(1, 2);"), [], ctx);
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});

test("named export aliases resolve to their local symbol", () => {
  const source = parse("function internal() { return 1; } export { internal as public };");

  expect(exportedLocalName(source, "public")).toBe("internal");
  expect(exportedLocalName(source, "internal")).toBe("internal");
});

test("export binding resolution traverses deep star re-export chains", () => {
  const depth = 2400;
  const entry = parse("");
  const dependencies = Array.from({ length: depth }, (_, index) => ({
    specifier: "./next",
    sourceId: `/src/${index}.ts`,
    ast: parse(index + 1 === depth
      ? "export function terminal() { return 1; }"
      : 'export * from "./next";'),
  }));
  const imports = [
    { importerId: "/src/entry.ts", specifier: "./0", sourceId: "/src/0.ts" },
    ...Array.from({ length: depth - 1 }, (_, index) => ({
      importerId: `/src/${index}.ts`,
      specifier: "./next",
      sourceId: `/src/${index + 1}.ts`,
    })),
  ];

  const resolved = resolveExportBinding(dependencies[0].ast, "terminal", entry, "/src/entry.ts", dependencies, imports);
  expect(resolved?.source).toBe(dependencies[depth - 1].ast);
  expect(resolved?.localName).toBe("terminal");
});

test("star re-export discovery traverses deep chains without recursive stack growth", () => {
  const depth = 6000;
  const entry = parse("");
  const dependencies = Array.from({ length: depth }, (_, index) => ({
    specifier: "./next",
    sourceId: `/src/${index}.ts`,
    ast: parse(index + 1 === depth
      ? "export function terminal() { return 1; } export default terminal;"
      : 'export * from "./next";'),
  }));
  const imports = [
    { importerId: "/src/entry.ts", specifier: "./0", sourceId: "/src/0.ts" },
    ...Array.from({ length: depth - 1 }, (_, index) => ({
      importerId: `/src/${index}.ts`,
      specifier: "./next",
      sourceId: `/src/${index + 1}.ts`,
    })),
  ];

  expect([...exportsFor(entry, "./0", entry, "/src/entry.ts", dependencies, imports) ?? []])
    .toEqual(["terminal"]);
});


function link(entry: string, dependencies: { specifier: string; source: string }[]) {
  const ctx = createContext();
  return generateModules(parse(entry), dependencies.map(({ specifier, source }) => ({
    specifier,
    ast: parse(source),
  })), ctx);
}

test("module resolver accepts repeated identical graph edges", () => {
  const dependency = parse("export function value() { return 1; }");
  const resolved = resolveLinkedSource("/src/entry.ts", "./value", [
    { specifier: "./value", sourceId: "/src/value.ts", ast: dependency },
  ], [
    { importerId: "/src/entry.ts", specifier: "./value", sourceId: "/src/value.ts" },
    { importerId: "/src/entry.ts", specifier: "./value", sourceId: "/src/value.ts" },
  ]);

  expect(resolved?.ast).toBe(dependency);
});

test("module resolver rejects conflicting duplicate graph edges", () => {
  const first = parse("export function first() { return 1; }");
  const second = parse("export function second() { return 2; }");
  const resolved = resolveLinkedSource("/src/entry.ts", "./value", [
    { specifier: "./value", sourceId: "/src/first.ts", ast: first },
    { specifier: "./value", sourceId: "/src/second.ts", ast: second },
  ], [
    { importerId: "/src/entry.ts", specifier: "./value", sourceId: "/src/first.ts" },
    { importerId: "/src/entry.ts", specifier: "./value", sourceId: "/src/second.ts" },
  ]);

  expect(resolved).toBeUndefined();
});

test("module identity survives equivalent source-table wrappers", () => {
  const entry = parse("export function entry() { return 1; }");
  const dependency = parse("export function remote() { return 2; }");
  const wrapped = { ...dependency };

  expect(sourceIdFor(wrapped, entry, "/src/entry.ts", [
    { specifier: "./remote", sourceId: "/src/remote.ts", ast: dependency },
  ])).toBe("/src/remote.ts");
});

test("source import lowering accepts equivalent source-table wrappers", () => {
  const source = parse('import { value } from "./dependency";');
  const wrapped = { ...source };
  const ctx = createContext();
  ctx.localModuleImportTables.push(source);
  ctx.localModuleImportSpecs.push("./dependency");

  const importNode = source.firstChildren[0];
  expect(importNode).not.toBe(-1);
  visit(importNode, wrapped, ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.localImportNames).toHaveLength(1);
});

test("linker rejects a dependency that aliases the entry module identity", () => {
  const ctx = generateModules(
    parse('export function entry() { return 1; }'),
    [{
      specifier: "./entry",
      sourceId: "/src/entry.ts",
      ast: parse("export function duplicate() { return 2; }"),
    }],
    createContext(),
    "/src/entry.ts",
    [],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module identity "/src/entry.ts" duplicates the entry module',
  ]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(0);
  expect(ctx.instructs.length).toBe(0);
});

test("function overload signatures are ignored while compiling the implementation", () => {
  const ctx = generate(
    parse("function format(value: string): string; function format(value: number): number; function format(value: any): any { return value; } let result = format(42);"),
    createContext(),
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.callFuncs).toHaveLength(1);
});

test("compiler supports six positional function arguments", () => {
  const ctx = generate(
    parse("function sum(a, b, c, d, e, f) { return a + b + c + d + e + f; } let result = sum(1, 2, 3, 4, 5, 6);"),
    createContext(),
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcParamCounts).toEqual([6]);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("compiler passes a seventh positional function argument on the stack", () => {
  const ctx = generate(
    parse("function sum(a, b, c, d, e, f, g) { return g; } let result = sum(1, 2, 3, 4, 5, 6, 7);"),
    createContext(),
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcParamCounts).toEqual([7]);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker rejects duplicate local names across import declarations", () => {
  const ctx = link(
    'import { first as value } from "./first"; import { second as value } from "./second"; let result = value();',
    [
      { specifier: "./first", source: "export function first() { return 1; }" },
      { specifier: "./second", source: "export function second() { return 2; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./first" imported by "<entry>" binds "value" more than once',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects duplicate local names within one named import", () => {
  const ctx = link(
    'import { first as value, second as value } from "./remote"; let result = value();',
    [{ specifier: "./remote", source: "export function first() { return 1; } export function second() { return 2; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./remote" imported by "<entry>" binds "value" more than once',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects an imported alias that shadows a local function", () => {
  const ctx = link(
    'import { remote as run } from "./remote"; function run() { return 1; } let result = run();',
    [{ specifier: "./remote", source: "export function remote() { return 2; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./remote" imported by "<entry>" binds "run", which conflicts with a local declaration',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects an imported alias that shadows a local const", () => {
  const ctx = link(
    'import { remote as value } from "./remote"; const value = 1;',
    [{ specifier: "./remote", source: "export function remote() { return 2; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./remote" imported by "<entry>" binds "value", which conflicts with a local declaration',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects a namespace import that shadows a local const", () => {
  const ctx = link(
    'import * as values from "./values"; const values = 1;',
    [{ specifier: "./values", source: "export const answer = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./values" imported by "<entry>" binds "values", which conflicts with a local declaration',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker keeps same-named private functions distinct across modules", () => {
  const ctx = link(
    'import { first } from "./first"; import { second } from "./second"; let a = first(); let b = second();',
    [
      { specifier: "./first", source: "function helper() { return 11; } export function first() { return helper(); }" },
      { specifier: "./second", source: "function helper() { return 22; } export function second() { return helper(); }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(6);
  expect(ctx.callFuncs).toEqual(expect.arrayContaining([0, 1, 2, 3]));
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker keeps imported aliases separate from same-named symbols in other modules", () => {
  const ctx = link(
    'import { remote as helper } from "./remote"; import { callPrivate } from "./private"; let a = helper(); let b = callPrivate();',
    [
      { specifier: "./remote", source: "export function remote() { return 31; }" },
      { specifier: "./private", source: "function helper() { return 47; } export function callPrivate() { return helper(); }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcOwnerSources).toHaveLength(ctx.funcIdentifierIndexes.length);
  expect(ctx.callFuncs).toEqual(expect.arrayContaining([1, 2, 3]));
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("named value import resolves the dependency array storage", () => {
  const ctx = link(
    'import { items } from "./state"; import { consume } from "./consumer"; consume(items);',
    [
      { specifier: "./state", source: "export const items = [];" },
      { specifier: "./consumer", source: "export function consume(values) { return values; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  const itemsId = readIntern("items", ctx);
  expect(itemsId).toBeGreaterThanOrEqual(0);
  expect(readGlobalNameOffset(itemsId, ctx)).toBeGreaterThanOrEqual(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker resolves a named function import from another source", () => {
  const ctx = link(
    'import { double } from "./math"; let result = double(21);',
    [{ specifier: "./math", source: "export function double(value) { return value * 2; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callOperands).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0xe8);
});

test("functions emit their return expression", () => {
  const ctx = link('import { answer } from "./answer"; let result = answer();', [
    { specifier: "./answer", source: "export function answer() { return 42; }" },
  ]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(code)).toContain(0x2a);
  expect(Array.from(code)).toEqual(expect.arrayContaining([0xb8, 0x2a, 0, 0, 0]));
});

test("linker resolves function calls across transitive modules in either order", () => {
  const ctx = link(
    'import { quadruple } from "./outer"; let result = quadruple(3);',
    [
      { specifier: "./outer", source: 'import { double } from "./math"; export function quadruple(value) { return double(double(value)); }' },
      { specifier: "./math", source: "export function double(value) { return value * 2; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callOperands).toHaveLength(3);
  expect(ctx.callFuncs).toEqual([0, 1, 1]);
});

test("linked compiler module lowers aliased path.resolve after guarded parameters", () => {
  const ctx = createContext();
  configureBuildContext(ctx, globalModules);

  generateModules(
    parse('import { build } from "./compiler"; const result = build("/src/main.ts", "/tmp/out");'),
    [{
      specifier: "./compiler",
      ast: parse(`
        import { resolve as pathResolve } from "path";
        export function build(sourcePath: string, out: string) {
          if (typeof sourcePath !== "string") throw new TypeError("invalid input");
          if (sourcePath === "") throw new TypeError("invalid input");
          if (typeof out !== "string") throw new TypeError("invalid output");
          if (out === "") throw new TypeError("invalid output");
          const entryId = pathResolve(sourcePath);
          return entryId;
        }
      `),
    }],
    ctx,
    "/src/entry.ts",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(code.some((_, index) => code[index] === 0xb8 && code[index + 1] === 0x09)).toBe(true);
});

test("linked path plugin remains callable after earlier imported helper calls", () => {
  const ctx = createContext();
  configureBuildContext(ctx, globalModules);

  generateModules(
    parse('import { build } from "./compiler"; const result = build("/src/main.ts", "/tmp/out");'),
    [
      {
        specifier: "./compiler",
        ast: parse(`
          import { createContext } from "./context";
          import { loadModules, configureBuildContext } from "./plugin";
          import { resolve as pathResolve } from "path";
          import { resolveEntry } from "./resolver";
          export function build(sourcePath: string, out: string) {
            if (typeof sourcePath !== "string") throw new TypeError("invalid input");
            if (sourcePath === "") throw new TypeError("invalid input");
            if (typeof out !== "string") throw new TypeError("invalid output");
            if (out === "") throw new TypeError("invalid output");
            const context = createContext();
            const pluginModules = loadModules();
            configureBuildContext(context, pluginModules);
            const entryId = pathResolve(sourcePath);
            const resolvedEntry = resolveEntry(sourcePath, "./index.ts");
            return entryId;
          }
        `),
      },
      {
        specifier: "./context",
        ast: parse("export function createContext() { return 1; }"),
      },
      {
        specifier: "./plugin",
        ast: parse("export function loadModules() { return 2; } export function configureBuildContext(context, modules) { return 0; }"),
      },
      {
        specifier: "./resolver",
        ast: parse(`
          import { resolve as pathResolve } from "path";
          export function resolveEntry(importerPath: string, specifier: string) {
            return pathResolve(importerPath, specifier);
          }
        `),
      },
    ],
    ctx,
    "/src/entry.ts",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  expect(code.some((_, index) => code[index] === 0xb8 && code[index + 1] === 0x09)).toBe(true);
});

test("linked dependency resolves a named plugin import", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generateModules(
    parse('import { run } from "./runner"; run();'),
    [{
      specifier: "./runner",
      ast: parse('import { ping } from "probe"; export function run() { ping(); }'),
    }],
    ctx,
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0x90);
});

test("linked plugin import is not shadowed by a same-named function in another module", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generateModules(
    parse('import { run } from "./runner"; import { other } from "./other"; run(); other();'),
    [
      {
        specifier: "./runner",
        ast: parse('import { ping } from "probe"; export function run() { ping(); }'),
      },
      {
        specifier: "./other",
        ast: parse('function ping() { return 7; } export function other() { return ping(); }'),
      },
    ],
    ctx,
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0x90);
});

test("linked dependency accepts a plugin side-effect import", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generateModules(
    parse('import { run } from "./runner"; run();'),
    [{
      specifier: "./runner",
      ast: parse('import "probe"; export function run() { return 7; }'),
    }],
    ctx,
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toContain(7);
});

test("linker reports an unresolved local module import", () => {
  const ctx = link('import { double } from "./missing"; let result = double(2);', []);

  expect(Array.from(ctx.warnings).some((warning) => warning.includes('cannot resolve linked module "./missing"'))).toBe(true);
});

test("linker rejects duplicate exported names within one module", () => {
  const ctx = link(
    'import { value } from "./duplicate"; let result = value();',
    [{ specifier: "./duplicate", source: "export function value() { return 1; } export function value() { return 2; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./duplicate" declares duplicate export "value"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects a named import that the target does not export", () => {
  const ctx = link('import { double } from "./math"; let result = double(2);', [
    { specifier: "./math", source: "function double(value) { return value * 2; }" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual(['linked module "./math" imported by "<entry>" does not export member "double"']);
  expect(ctx.instructs.length).toBe(0);
});

test("linker resolves aliased named function imports", () => {
  const ctx = link('import { double as twice } from "./math"; let result = twice(2);', [
    { specifier: "./math", source: "export function double(value) { return value * 2; }" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callOperands).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([1]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0xe8);
});

test("linker accepts a named import of an exported numeric object", () => {
  const ctx = link(
    'import { SyntaxKind } from "./syntax"; let result = SyntaxKind.ExpressionStatement;',
    [{ specifier: "./syntax", source: "export const SyntaxKind = { ExpressionStatement: 245 };" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompilerContext collection fields retain their Map and Set API kinds", () => {
  const ctx = createContext();
  ctx.modules = loadModules([
    ["Map", "object", ["constructor", "has", "set"], [() => 0, () => 0, () => 0]],
    ["Set", "object", ["constructor", "has", "add"], [() => 0, () => 0, () => 0]],
  ]);
  generate(parse(`
    function inspect(ctx) {
      const keys = ctx.warningKeys;
      const imports = ctx.namespaceImports;
      keys.add("warning");
      keys.has("warning");
      imports.set("item", 1);
      imports.has("item");
      ctx.warningKeys.has("direct");
    }
  `), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("registered global function modules lower bare function calls", () => {
  const ctx = createContext();
  ctx.modules = loadModules([["BigInt", "function", ["call"], [bigInt]]]);
  generate(parse("let value = BigInt(42);"), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker resolves a named import of an exported numeric constant", () => {
  const ctx = link(
    'import { ELF_CODE_OFFSET } from "./elf"; let result = ELF_CODE_OFFSET;',
    [{ specifier: "./elf", source: "export const ELF_CODE_OFFSET = 0xb0;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toEqual(
    expect.arrayContaining([0xb0]),
  );
});

test("linker resolves every binding in a multi-declarator export", () => {
  const ctx = link(
    'import { SECOND } from "./values"; let result = SECOND;',
    [{ specifier: "./values", source: "export const FIRST = 1, SECOND = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toContain(42);
});

test("linker accepts exported constants with expression initializers", () => {
  const ctx = link('import { VALUE } from "./values"; let result = VALUE;', [
    { specifier: "./values", source: "export const VALUE = 40 + 2;" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker folds imported bitwise numeric constants without global registers", () => {
  const ctx = link('import { MASK } from "./flags"; let result = MASK;', [
    { specifier: "./flags", source: "const READ = 1; const WRITE = 2; export const MASK = READ | WRITE;" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const maskId = readIntern("MASK", ctx);
  expect(readNumericConstant(maskId, ctx)).toBe(3);
  expect(readGlobalNameRegister(maskId, ctx)).toBeUndefined();
  expect(readGlobalNameRegister(readIntern("result", ctx), ctx)).toBeDefined();
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toContain(3);
});

test("linker skips unreferenced exported object constants", () => {
  const ctx = link('import { read } from "./ops"; let result = read();', [
    { specifier: "./ops", source: "export const CmpOp = { Lt: 0, Gt: 1 }; export function read() { return 1; }" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readGlobalNameRegister(readIntern("CmpOp", ctx), ctx)).toBeUndefined();
  expect(readGlobalNameRegister(readIntern("result", ctx), ctx)).toBeDefined();
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker lets a linked function read private module constants", () => {
  const ctx = link('import { readValue } from "./state"; let result = readValue();', [
    { specifier: "./state", source: "const value = 2; export function readValue() { return value; }" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker rejects mutable module state that functions could not persist", () => {
  const ctx = link('import { bump } from "./state"; let result = bump();', [
    { specifier: "./state", source: "let n = 1; export function bump() { n = n + 1; return n; }" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module has mutable top-level state in ./state at byte 0 (kind 244)',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects top-level state declared in two modules", () => {
  const ctx = link("let result = 1;", [
    { specifier: "./a", source: "const x = 1;" },
    { specifier: "./b", source: "const x = 2;" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual(['linked modules declare duplicate top-level state in ./b at byte 0 (kind 244)']);
  expect(ctx.instructs.length).toBe(0);
});

test("linker shares identical private numeric constants across modules", () => {
  const ctx = link("let result = 1;", [
    { specifier: "./a", source: "const RAX = 0;" },
    { specifier: "./b", source: "const RAX = 0;" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker still rejects duplicate non-numeric private constants", () => {
  const ctx = link("let result = 1;", [
    { specifier: "./a", source: 'const mode = "fast";' },
    { specifier: "./b", source: 'const mode = "fast";' },
  ]);

  expect(Array.from(ctx.warnings)).toEqual(['linked modules declare duplicate top-level state in ./b at byte 0 (kind 244)']);
  expect(ctx.instructs.length).toBe(0);
});

test("linker does not merge duplicate exported constants", () => {
  const ctx = link("let result = 1;", [
    { specifier: "./a", source: "export const VALUE = 1;" },
    { specifier: "./b", source: "export const VALUE = 1;" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([
    'linked modules declare duplicate top-level state in ./b at byte 7 (kind 244)',
  ]);
  expect(ctx.instructs.length).toBe(0);
});


test("linked dependency diagnostics identify unsupported source locations", () => {
  const ctx = generateModules(parse(""), [{
    specifier: "./side",
    sourceId: "/project/side.ts",
    ast: parseNativeSource("console.log(1);"),
  }], createContext());

  expect(ctx.warnings.size).toBe(1);
  expect(Array.from(ctx.warnings)[0]).toContain(
    "linked module has unsupported top-level state in /project/side.ts at byte 0 (kind ",
  );
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects top-level statements that are not declarations", () => {
  const ctx = link("let result = 1;", [
    { specifier: "./side", source: "console.log(1);" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual(['linked module has unsupported top-level state in ./side at byte 0 (kind 245)']);
  expect(ctx.instructs.length).toBe(0);
});

test("linker erases the compiler AST column enum", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  const ctx = generateModules(table("let result = 1;"), [
    { specifier: "./ast", ast: table("export enum AstColumn { source = 0, kinds = 2 }") },
  ], createContext());

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker rejects unsupported runtime enums", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  const ctx = generateModules(table("let result = 1;"), [
    { specifier: "./values", ast: table("export enum Values { One = 1 }") },
  ], createContext());

  expect(Array.from(ctx.warnings)).toEqual(['linked module has unsupported top-level enum in ./values at byte 0 (kind 187)']);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects duplicate module specifiers", () => {
  const source = "export function value() { return 1; }";
  const ctx = link("let result = value();", [
    { specifier: "./dep", source },
    { specifier: "./dep", source },
  ]);

  expect(Array.from(ctx.warnings)).toEqual(['duplicate linked module specifier: ./dep']);
});

test("linker erases explicit type-only named imports", () => {
  const ctx = link('import type { CompilerContext } from "./context"; let result = 1;', []);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.imports).toEqual([]);
});

test("linker erases explicit type-only namespace imports", () => {
  const ctx = link('import type * as ts from "typescript"; let result = 1;', []);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.imports).toEqual([]);
});

test("import binds an aliased plugin function to its local name", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generate(parse('import { ping as pong } from "probe"; pong();'), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0x90);
});

test("import lowers a plugin namespace and member call", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generate(parse('import * as api from "probe"; api.ping();'), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0x90);
});

test("linker resolves named imports through transitive star re-exports", () => {
  const ctx = link(
    'import { answer } from "./barrel"; let result = answer();',
    [
      { specifier: "./barrel", source: 'export * from "./middle";' },
      { specifier: "./middle", source: 'export * from "./values";' },
      { specifier: "./values", source: "export function answer() { return 42; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker lowers function imports through transitive star re-exports", () => {
  const ctx = link(
    'import { answer } from "./barrel"; let result = answer();',
    [
      { specifier: "./barrel", source: 'export * from "./middle";' },
      { specifier: "./middle", source: 'export * from "./values";' },
      { specifier: "./values", source: "export function answer() { return 42; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker lowers explicit re-export aliases to the original function", () => {
  const ctx = link(
    'import { publicName } from "./barrel"; let result = publicName();',
    [
      { specifier: "./barrel", source: 'export { internal as publicName } from "./impl";' },
      { specifier: "./impl", source: "export function internal() { return 42; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("star re-exports traverse cyclic module graphs without recursion loops", () => {
  const ctx = link(
    'import { answer } from "./a"; answer();',
    [
      { specifier: "./a", source: 'export * from "./b";' },
      { specifier: "./b", source: 'export * from "./a"; export * from "./values";' },
      { specifier: "./values", source: "export function answer() { return 42; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
});

test("linker rejects named imports made ambiguous by star re-exports", () => {
  const ctx = link(
    'import { answer } from "./barrel"; let result = answer();',
    [
      { specifier: "./barrel", source: 'export * from "./first"; export * from "./second";' },
      { specifier: "./first", source: "export function answer() { return 1; }" },
      { specifier: "./second", source: "export function answer() { return 2; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./barrel" imported by "<entry>" does not export member "answer"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker resolves local re-exports of imported function bindings", () => {
  const ctx = link(
    'import { publicName } from "./barrel"; let result = publicName();',
    [
      {
        specifier: "./barrel",
        source: 'import { implementation as internal } from "./implementation"; export { internal as publicName };',
      },
      {
        specifier: "./implementation",
        source: "export function implementation() { return 42; }",
      },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker preserves one binding forwarded by multiple star re-exports", () => {
  const ctx = link(
    'import { answer } from "./barrel"; let result = answer();',
    [
      { specifier: "./barrel", source: 'export * from "./first"; export * from "./second";' },
      { specifier: "./first", source: "export function answer() { return 42; }" },
      { specifier: "./second", source: 'export * from "./first";' },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("explicit named re-exports take precedence over conflicting star exports", () => {
  const entry = parse("");
  const preferred = parse("export function answer() { return 1; }");
  const other = parse("export function answer() { return 2; }");
  const barrel = parse('export { answer } from "./preferred"; export * from "./other";');
  const dependencies = [
    { specifier: "./barrel", ast: barrel },
    { specifier: "./preferred", ast: preferred },
    { specifier: "./other", ast: other },
  ];

  expect(resolveExportBinding(barrel, "answer", entry, undefined, dependencies, undefined)).toEqual({
    source: preferred,
    localName: "answer",
  });
});

test("star re-exports accept repeated identical graph edges", () => {
  const entry = parse('import { answer } from "./barrel"; answer();');
  const barrel = parse('export * from "./values";');
  const values = parse("export function answer() { return 42; }");
  const ctx = generateModules(
    entry,
    [
      { specifier: "./barrel", sourceId: "/src/barrel.ts", ast: barrel },
      { specifier: "./values", sourceId: "/src/values.ts", ast: values },
    ],
    createContext(),
    "/src/entry.ts",
    [
      { importerId: "/src/entry.ts", specifier: "./barrel", sourceId: "/src/barrel.ts" },
      { importerId: "/src/barrel.ts", specifier: "./values", sourceId: "/src/values.ts" },
      { importerId: "/src/barrel.ts", specifier: "./values", sourceId: "/src/values.ts" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
});

test("star re-exports reject conflicting duplicate graph edges", () => {
  const entry = parse('import { answer } from "./barrel"; answer();');
  const barrel = parse('export * from "./values";');
  const values = parse("export function answer() { return 42; }");
  const other = parse("export function answer() { return 7; }");
  const ctx = generateModules(
    entry,
    [
      { specifier: "./barrel", sourceId: "/src/barrel.ts", ast: barrel },
      { specifier: "./values", sourceId: "/src/values.ts", ast: values },
      { specifier: "./other", sourceId: "/src/other.ts", ast: other },
    ],
    createContext(),
    "/src/entry.ts",
    [
      { importerId: "/src/entry.ts", specifier: "./barrel", sourceId: "/src/barrel.ts" },
      { importerId: "/src/barrel.ts", specifier: "./values", sourceId: "/src/values.ts" },
      { importerId: "/src/barrel.ts", specifier: "./values", sourceId: "/src/other.ts" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./barrel" imported by "/src/entry.ts" does not export member "answer"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("namespace imports resolve named re-exports to factory functions", () => {
  const reexport = parse('export { createContext } from "./context";');
  expect(reexport.kinds[reexport.firstChildren[0]]).toBe(SyntaxKind.ExportDeclaration);
  const ctx = link(
    'import * as codegen from "./codegen"; const context = codegen.createContext(); if (!Number.isSafeInteger(context.instructs.length)) { let result = 1; }',
    [
      { specifier: "./codegen", source: 'export { createContext } from "./context";' },
      { specifier: "./context", source: "export function createContext() { return { instructs: new Bytes(32) }; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("namespace factory results expose nested object fields in if conditions", () => {
  const ctx = link(
    'import * as codegen from "./context"; const context = codegen.createContext(); if (!Number.isSafeInteger(context.instructs.length)) { let result = 1; }',
    [{ specifier: "./context", source: "export function createContext() { return { instructs: new Bytes(32) }; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linker validates private namespace members through typed receivers", () => {
  const ctx = link(
    'import * as codegen from "./context"; const secret = (codegen as any).SECRET;',
    [{ specifier: "./context", source: "export function createContext() { return 1; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./context" does not export namespace member "SECRET"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker validates private namespace element reads through typed receivers", () => {
  const ctx = link(
    'import * as codegen from "./context"; const secret = ((codegen as any))["SECRET"];',
    [{ specifier: "./context", source: "export function createContext() { return 1; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./context" does not export namespace member "SECRET"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("namespace factory property access unwraps typed namespace receivers", () => {
  const ctx = link(
    'import * as codegen from "./context"; const context = (codegen as any).createContext(); if (!Number.isSafeInteger(context.instructs.length)) { let result = 1; }',
    [{ specifier: "./context", source: "export function createContext() { return { instructs: new Bytes(32) }; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.funcReturnLayouts[0]).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions combine imported constants with namespace factory object fields", () => {
  const ctx = link(
    'import { ELF_CODE_OFFSET } from "./elf"; import * as codegen from "./context"; const context = codegen.createContext(); if (!Number.isSafeInteger(ELF_CODE_OFFSET + context.instructs.length + context.internPool.length)) { let result = 1; }',
    [
      { specifier: "./elf", source: "export const ELF_CODE_OFFSET = 64;" },
      { specifier: "./context", source: "export function createContext() { return { instructs: new Bytes(32), internPool: new Bytes(32) }; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("linked dependency lowers a plugin namespace import", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generateModules(
    parse('import { run } from "./runner"; run();'),
    [{
      specifier: "./runner",
      ast: parse('import * as api from "probe"; export function run() { api.ping(); }'),
    }],
    ctx,
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0x90);
});

test("side-effect import accepts a registered plugin module without bindings", () => {
  const ctx = createContext();
  ctx.modules = pluginModuleTable(
    "probe",
    ["ping"],
    [(_args, state) => { state.instructs.push(0x90); }],
  );

  generate(parse('import "probe";'), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.imports).toEqual([]);
  expect(ctx.instructs.length).toBe(0);
});

test("selfhost lowers the plugin registry side-effect import", () => {
  const ctx = createContext();
  ctx.deferPluginErrors = true;

  generate(parse('import "./plugins/index";'), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.imports).toEqual([]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker resolves function calls through a local namespace import", () => {
  const ctx = link(
    'import * as math from "./math"; let result = math.double(21);',
    [{ specifier: "./math", source: "export function double(value) { return value * 2; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callOperands).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.buffer.subarray(0, ctx.instructs.length)).toContain(0xe8);
});

test("namespace calls retain exported function return metadata", () => {
  const objectResult = link(
    'import * as factory from "./factory"; let result = factory.make();',
    [{ specifier: "./factory", source: "export function make() { return { value: 42 }; }" }],
  );

  expect(Array.from(objectResult.warnings)).toEqual([]);
  expect(objectResult.callFuncs).toEqual([0]);
  expect(objectResult.funcReturnLayouts[0]).toBeGreaterThanOrEqual(0);

  const parameterResult = link(
    'import * as identity from "./identity"; let result = identity.echo(42);',
    [{ specifier: "./identity", source: "export function echo(value) { return value; }" }],
  );

  expect(Array.from(parameterResult.warnings)).toEqual([]);
  expect(parameterResult.callFuncs).toEqual([0]);
  expect(parameterResult.funcReturnParamIndices[0]).toBe(0);
});


test("linker rejects a namespace read of a non-exported member", () => {
  const ctx = link(
    'import * as math from "./math"; let result = math.SECRET;',
    [{ specifier: "./math", source: "export const VALUE = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" does not export namespace member "SECRET"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects a namespace element read of a non-exported member", () => {
  const ctx = generateModules(
    parse('import * as math from "./math"; let value = math["SECRET"];'),
    [{ specifier: "./math", ast: parse("export function add() {}") }],
    createContext(),
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" does not export namespace member "SECRET"',
  ]);
});

test("linker rejects dynamic computed namespace member access", () => {
  const ctx = link(
    'import * as math from "./math"; let key = "VALUE"; let result = math[key];',
    [{ specifier: "./math", source: "export const VALUE = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" uses unsupported computed namespace member access',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects namespace imports used as runtime values", () => {
  const ctx = link(
    'import * as math from "./math"; function consume(value) { return value; } consume(math);',
    [{ specifier: "./math", source: "export function add() { return 1; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" uses namespace import "math" as a value; namespace objects are unsupported',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("namespace parameter shadows an imported namespace in function scope", () => {
  const source = parse('import * as math from "./math"; function read(math) { return math.privateValue; }');
  const ctx = createContext();

  expect(checkImports(source, source, [{
    specifier: "./math",
    ast: parse("export function add() { return 1; }"),
  }], ctx)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("namespace arrow parameters shadow imported namespaces", () => {
  const source = parse('import * as math from "./math"; const arrow = (math) => math.privateValue;');
  const ctx = createContext();

  expect(checkImports(source, source, [{
    specifier: "./math",
    ast: parse("export function add() { return 1; }"),
  }], ctx)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("namespace imports are shadowed by local declarations inside functions", () => {
  const ctx = link(
    'import * as math from "./math"; function read() { const math = { privateValue: 1 }; return math.privateValue; }',
    [{ specifier: "./math", source: "export function add() { return 1; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("namespace imports respect var hoisting from nested blocks", () => {
  const source = parse('import * as math from "./math"; function read() { { var math = { privateValue: 1 }; } return math.privateValue; }');
  const ctx = createContext();

  expect(checkImports(source, source, [{
    specifier: "./math",
    ast: parse("export function publicValue() { return 1; } function privateValue() { return 2; }"),
  }], ctx)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("namespace imports are shadowed by destructured local declarations", () => {
  const source = parse('import * as math from "./math"; function read() { const { math } = { math: { privateValue: 1 } }; return math.privateValue; }');
  const ctx = createContext();

  expect(checkImports(source, source, [{
    specifier: "./math",
    ast: parse("export function add() { return 1; }"),
  }], ctx)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("linker rejects a private namespace member through optional property access", () => {
  const ctx = link(
    'import * as math from "./math"; let result = math?.SECRET;',
    [{ specifier: "./math", source: "export const VALUE = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" does not export namespace member "SECRET"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects a private namespace member through optional element access", () => {
  const ctx = link(
    'import * as math from "./math"; let result = math?.["SECRET"];',
    [{ specifier: "./math", source: "export const VALUE = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" does not export namespace member "SECRET"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker rejects a namespace call of a non-exported member", () => {
  const ctx = link(
    'import * as math from "./math"; let result = math.SECRET();',
    [{ specifier: "./math", source: "export function VALUE() { return 42; }" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./math" does not export namespace member "SECRET"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linker resolves exported constants through a local namespace import", () => {
  const ctx = link(
    'import * as math from "./math"; let result = math.VALUE;',
    [{ specifier: "./math", source: "export const VALUE = 42;" }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toContain(42);
});

test("namespace constants are not hidden by same-named functions in other modules", () => {
  const ctx = link(
    'import * as values from "./values"; import { run } from "./runner"; let result = values.VALUE; run();',
    [
      { specifier: "./values", source: "export const VALUE = 42;" },
      { specifier: "./runner", source: "function VALUE() { return 1; } export function run() { return VALUE(); }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toContain(42);
});

test("linker rejects duplicate private constant names across modules instead of overwriting values", () => {
  const ctx = link(
    'import { readA } from "./a"; import { readB } from "./b"; let result = readA() + readB();',
    [
      { specifier: "./a", source: "const VALUE = 1; export function readA() { return VALUE; }" },
      { specifier: "./b", source: "const VALUE = 2; export function readB() { return VALUE; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked modules declare duplicate top-level state in ./b at byte 0 (kind 244)',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("linked dependency reads constants through its namespace import", () => {
  const ctx = link(
    'import { read } from "./reader"; let result = read();',
    [
      { specifier: "./reader", source: 'import * as math from "./math"; export function read() { return math.VALUE; }' },
      { specifier: "./math", source: "export const VALUE = 42;" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toContain(42);
});

test("linked dependency resolves calls through its local namespace import", () => {
  const ctx = link(
    'import { run } from "./runner"; let result = run();',
    [
      { specifier: "./runner", source: 'import * as math from "./math"; export function run() { return math.double(21); }' },
      { specifier: "./math", source: "export function double(value) { return value * 2; }" },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callOperands).toHaveLength(2);
  expect(ctx.callFuncs).toEqual([0, 1]);
});


test("linker preserves return layout and parameter metadata for aliased imports", () => {
  const objectResult = link(
    'import { make as create } from "./factory"; let result = create();',
    [{ specifier: "./factory", source: "export function make() { return { value: 42 }; }" }],
  );

  expect(Array.from(objectResult.warnings)).toEqual([]);
  expect(objectResult.funcReturnLayouts[1]).toBeGreaterThanOrEqual(0);
  expect(objectResult.funcReturnLayouts[1]).toBe(objectResult.funcReturnLayouts[0]);

  const parameterResult = link(
    'import { identity as echo } from "./identity"; let result = echo(42);',
    [{ specifier: "./identity", source: "export function identity(value) { return value; }" }],
  );

  expect(Array.from(parameterResult.warnings)).toEqual([]);
  expect(parameterResult.funcReturnParamIndices[1]).toBe(0);
  expect(parameterResult.funcReturnParamIndices[1]).toBe(parameterResult.funcReturnParamIndices[0]);
});


test("native parser represents and links default imports as the default binding", () => {
  const entry = parse('import remote from "./remote"; let result = remote();');
  const importNode = entry.firstChildren[0];
  const info = importInfo(entry, importNode);

  expect(info.defaultLocal).toBe("remote");
  expect(info.importedNames).toEqual(["default"]);
  expect(info.localNames).toEqual(["remote"]);

  const ctx = link('import remote from "./remote"; let result = remote();', [
    {
      specifier: "./remote",
      source: "function remote() { return 2; } export default remote;",
    },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native parser keeps default and named imports distinct in one clause", () => {
  const entry = parse('import remote, { value as local } from "./remote";');
  const info = importInfo(entry, entry.firstChildren[0]);

  expect(info.defaultLocal).toBe("remote");
  expect(info.importedNames).toEqual(["default", "value"]);
  expect(info.localNames).toEqual(["remote", "local"]);
});

test("TypeScript frontend links default imports to default exports", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  const ctx = generateModules(
    table('import remote from "./remote"; let result = remote();'),
    [{ specifier: "./remote", ast: table("export default function remote() { return 2; }") }],
    createContext(),
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend rejects default imports when dependency has no default export", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  const ctx = generateModules(
    table('import remote from "./remote"; let result = remote();'),
    [{ specifier: "./remote", ast: table("export function remote() { return 2; }") }],
    createContext(),
  );

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./remote" imported by "<entry>" does not export member "default"',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("TypeScript frontend detects imported names shadowed by destructuring", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  for (const declaration of ["const { remote: value } = source;", "const [value] = source;"]) {
    const ctx = generateModules(table(`import { remote as value } from "./remote"; ${declaration}`), [
      { specifier: "./remote", ast: table("export function remote() { return 2; }") },
    ], createContext());

    expect(Array.from(ctx.warnings)).toEqual([
      'linked module "./remote" imported by "<entry>" binds "value", which conflicts with a local declaration',
    ]);
    expect(ctx.instructs.length).toBe(0);
  }
});

test("TypeScript frontend detects import aliases shadowed by variable declaration lists", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  const ctx = generateModules(table('import { remote as value } from "./remote"; const value = 1;'), [
    { specifier: "./remote", ast: table("export function remote() { return 2; }") },
  ], createContext());

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./remote" imported by "<entry>" binds "value", which conflicts with a local declaration',
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("TypeScript frontend excludes type-only specifiers from runtime imports", () => {
  const source = parseTypeScriptSource(
    "mixed-imports.ts",
    "import { type InterfaceOnly, runtimeValue as localValue } from './mixed'; import { type OnlyType } from './types'; import type { WholeModule } from './whole';",
  ) as ts.SourceFile;
  const ast = typeScriptAstTable(source);
  const firstImport = ast.firstChildren[0];

  expect(moduleImports(ast)).toEqual(["./mixed"]);
  expect(importInfo(ast, firstImport)).toEqual({
    spec: "./mixed",
    namespace: undefined,
    defaultLocal: undefined,
    importedNames: ["runtimeValue"],
    localNames: ["localValue"],
  });
});

test("TypeScript export assignments expose the default name to named imports", () => {
  const source = parseTypeScriptSource("default.ts", "const value = 42; export default value;") as ts.SourceFile;
  const ast = typeScriptAstTable(source);

  expect([...exportedNames(ast)]).toEqual(["default"]);

  const entry = parse('import { default as importedDefault } from "./default";');
  const ctx = generateModules(entry, [{
    specifier: "./default",
    sourceId: "/src/default.ts",
    ast,
  }], createContext(), "/src/entry.ts", [{
    importerId: "/src/entry.ts",
    specifier: "./default",
    sourceId: "/src/default.ts",
  }]);

  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("star re-exports do not forward a dependency default assignment", () => {
  const ctx = link('import { default as value } from "./barrel";', [
    { specifier: "./barrel", source: 'export * from "./values";' },
    { specifier: "./values", source: "const value = 42; export default value;" },
  ]);

  expect(Array.from(ctx.warnings)).toEqual([
    'linked module "./barrel" imported by "<entry>" does not export member "default"',
  ]);
});

test("linker rejects TypeScript namespace re-exports until module namespace storage is supported", () => {
  const ast = typeScriptAstTable(
    parseTypeScriptSource("barrel.ts", 'export * as tools from "./tools";') as ts.SourceFile,
  );
  const ctx = generateModules(parse(""), [{ specifier: "./barrel", ast }], createContext());

  expect(Array.from(ctx.warnings)).toEqual([
    `linked module uses unsupported namespace re-export in ./barrel at byte 0 (kind ${SyntaxKind.ExportDeclaration})`,
  ]);
  expect(ctx.instructs.length).toBe(0);
});

test("TypeScript frontend preserves namespace re-exports as explicit exports, not star exports", () => {
  const table = (source: string) => typeScriptAstTable(
    parseTypeScriptSource("test.ts", source) as ts.SourceFile,
  );
  const entry = table('export * as tools from "./tools";');
  expect([...exportedNames(entry)]).toEqual(["tools"]);
  expect(exportsFor(entry, "./barrel", entry, undefined, [
    { specifier: "./barrel", ast: entry },
  ], undefined)).toEqual(new Set(["tools"]));
});

test("TypeScript frontend excludes type-only specifiers from runtime exports", () => {
  const source = parseTypeScriptSource(
    "mixed.ts",
    "export { type InterfaceOnly, runtimeValue }; export { type ReexportOnly, runtimeFunction } from './other';",
  ) as ts.SourceFile;
  const ast = typeScriptAstTable(source);

  expect([...exportedNames(ast)]).toEqual(["runtimeValue", "runtimeFunction"]);
  expect(moduleImports(ast)).toEqual(["./other"]);
});

test("module graph decodes all JavaScript line continuation characters", () => {
  // This fixture includes U+2028, so encode it as UTF-8 rather than using
  // the ASCII-only convenience parser used by most compile tests.
  const source = new Bytes(128);
  source.writeUtf8('import "./line\\\nfeed"; import "./paragraph\\\u2028separator"; import "./line\\\r\nending";');
  const text = new TextDecoder().decode(source.buffer.subarray(0, source.length));
  const ast = typeScriptAstTable(
    parseTypeScriptSource("continuations.ts", text) as import("typescript").SourceFile,
  );

  expect(moduleImports(ast)).toEqual(["./linefeed", "./paragraphseparator", "./lineending"]);
});

test("module graph decodes escaped import specifiers to their JavaScript string values", () => {
  const ast = parse('import "./\\x6eamed"; export * from "./\\u{6e}amespace";');

  expect(moduleImports(ast)).toEqual(["./named", "./namespace"]);
  expect(importInfo(ast, ast.firstChildren[0]).spec).toBe("./named");
});

test("module graph reads dependency specifiers from import AST nodes", () => {
  const ast = parse(`
    import { value } from "./named";
    import * as tools from "./namespace";
    import "./side-effect";
    import type { CompilerContext } from "./types";
    let result = value + tools.answer;
  `);

  expect(moduleImports(ast)).toEqual(["./named", "./namespace", "./side-effect"]);
});


test("module resolution scopes identical specifiers to their importer", () => {
  const fromA = { specifier: "./shared", importerId: "/src/a.ts", sourceId: "/src/shared-a.ts", ast: parse("export function fromA() { return 1; }") };
  const fromB = { specifier: "./shared", importerId: "/src/b.ts", sourceId: "/src/shared-b.ts", ast: parse("export function fromB() { return 2; }") };

  expect(resolveLinkedSource("/src/a.ts", "./shared", [fromA, fromB])).toBe(fromA);
  expect(resolveLinkedSource("/src/b.ts", "./shared", [fromA, fromB])).toBe(fromB);
  expect(resolveLinkedSource("/src/c.ts", "./shared", [fromA, fromB])).toBeUndefined();
});


test("linker lowers identical relative imports against each owning source", () => {
  const ctx = generateModules(
    parse('import { run } from "./a"; import { fromA } from "./shared"; run(); fromA();'),
    [
      {
        specifier: "./a",
        importerId: "/src/entry.ts",
        sourceId: "/src/a.ts",
        ast: parse('import { fromB } from "./shared"; export function run() { return fromB(); }'),
      },
      {
        specifier: "./shared",
        importerId: "/src/entry.ts",
        sourceId: "/src/shared-a.ts",
        ast: parse("export function fromA() { return 1; }"),
      },
      {
        specifier: "./shared",
        importerId: "/src/a.ts",
        sourceId: "/src/shared-b.ts",
        ast: parse("export function fromB() { return 2; }"),
      },
    ],
    createContext(),
    "/src/entry.ts",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toEqual(expect.arrayContaining([0, 1, 2]));
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("module graph keeps distinct edges separate when identities contain NUL characters", () => {
  const nul = String.fromCharCode(0);
  const entryId = `a${nul}b`;
  let discovered = 0;
  const graph = loadModuleGraph({
    entryId,
    entry: parse(""),
    getImports: () => discovered++ === 0 ? ["c"] : discovered === 2 ? [`b${nul}c`] : [],
    resolve: (importerId, specifier) => {
      if (importerId === entryId && specifier === "c") return "a";
      if (importerId === "a" && specifier === `b${nul}c`) return "different";
      return undefined;
    },
    readSource: () => "",
    parseSource: (_sourceId, source) => parse(source),
  });

  expect(graph.imports).toEqual([
    { importerId: entryId, specifier: "c", sourceId: "a" },
    { importerId: "a", specifier: `b${nul}c`, sourceId: "different" },
  ]);
});

test("module graph rejects an empty entry identity before traversal", () => {
  expect(() => loadModuleGraph({
    entryId: "",
    entry: parse('import "./dependency";'),
    getImports: () => { throw new Error("must not traverse an invalid entry"); },
    resolve: () => { throw new Error("must not resolve from an invalid entry"); },
    readSource: () => { throw new Error("must not read dependencies"); },
    parseSource: (_sourceId, source) => parse(source),
  })).toThrow("module graph entry identity must not be empty");
});

test("module graph rejects empty import specifiers before resolution", () => {
  expect(() => loadModuleGraph({
    entryId: "/src/entry.ts",
    entry: parse(""),
    getImports: () => [""],
    resolve: () => { throw new Error("must not resolve an empty specifier"); },
    readSource: () => { throw new Error("must not read a dependency"); },
    parseSource: (_sourceId, source) => parse(source),
  })).toThrow('module import specifier from "/src/entry.ts" must not be empty');
});

test("module graph rejects inconsistent resolution for a repeated unresolved edge", () => {
  let calls = 0;

  expect(() => loadModuleGraph({
    entryId: "/src/entry.ts",
    entry: parse('import "./optional"; import "./optional";'),
    getImports: moduleImports,
    resolve: () => calls++ === 0 ? undefined : "/src/optional.ts",
    readSource: () => { throw new Error("must not read an inconsistently resolved edge"); },
    parseSource: (_sourceId, source) => parse(source),
  })).toThrow('ambiguous module resolution for "./optional" from "/src/entry.ts"');
  expect(calls).toBe(2);
});

test("module graph rejects empty resolved module identities", () => {
  expect(() => loadModuleGraph({
    entryId: "/src/entry.ts",
    entry: parse('import "./empty";'),
    getImports: moduleImports,
    resolve: () => "",
    readSource: () => { throw new Error("must not read an empty identity"); },
    parseSource: (_sourceId, source) => parse(source),
  })).toThrow('module resolver returned an empty identity for "./empty" from "/src/entry.ts"');
});

test("module graph deduplicates repeated imports from the same source", async () => {
  const graph = await loadModuleGraph({
    entryId: "/src/entry.ts",
    entry: parse('import { first } from "./shared"; import { second } from "./shared";'),
    getImports: moduleImports,
    resolve: () => "/src/shared.ts",
    readSource: () => "export function first() { return 1; } export function second() { return 2; }",
    parseSource: (_sourceId, source) => parse(source),
  });

  expect(graph.modules).toHaveLength(1);
  expect(graph.imports).toEqual([{
    importerId: "/src/entry.ts",
    specifier: "./shared",
    sourceId: "/src/shared.ts",
  }]);
});

test("module graph traverses deep dependency chains without recursive stack growth", () => {
  const depth = 6000;
  let discovered = 0;
  const empty = parse("");
  const graph = loadModuleGraph({
    entryId: "0",
    entry: empty,
    getImports: () => discovered++ < depth ? ["./next"] : [],
    resolve: (importerId) => String(Number(importerId) + 1),
    readSource: () => "",
    parseSource: () => empty,
  });

  expect(graph.modules).toHaveLength(depth);
  expect(graph.modules[0].sourceId).toBe("1");
  expect(graph.modules[depth - 1].sourceId).toBe(String(depth));
  expect(graph.imports).toHaveLength(depth);
});

test("module graph loads transitive dependencies once and preserves cyclic import edges", async () => {
  const sources: Record<string, string> = {
    "/src/a.ts": 'import "./shared";',
    "/src/b.ts": 'import "./shared";',
    "/src/shared.ts": 'import "./entry";',
  };
  const resolutions: Record<string, string> = {
    "/src/entry.ts:./a": "/src/a.ts",
    "/src/entry.ts:./b": "/src/b.ts",
    "/src/a.ts:./shared": "/src/shared.ts",
    "/src/b.ts:./shared": "/src/shared.ts",
    "/src/shared.ts:./entry": "/src/entry.ts",
  };
  const reads: string[] = [];
  const graph = await loadModuleGraph({
    entryId: "/src/entry.ts",
    entry: parse('import "./a"; import "./b";'),
    getImports: moduleImports,
    resolve: (importer, specifier) => resolutions[importer + ":" + specifier],
    readSource: (sourceId) => {
      reads.push(sourceId);
      return sources[sourceId];
    },
    parseSource: (_sourceId, source) => parse(source),
  });

  expect(graph.modules.map((module) => module.sourceId)).toEqual([
    "/src/a.ts",
    "/src/shared.ts",
    "/src/b.ts",
  ]);
  expect(graph.imports).toHaveLength(5);
  expect(reads.filter((sourceId) => sourceId === "/src/shared.ts")).toHaveLength(1);
  expect(graph.imports).toContainEqual({
    importerId: "/src/shared.ts",
    specifier: "./entry",
    sourceId: "/src/entry.ts",
  });
});

test("module import edges allow one module to be shared by multiple importers", () => {
  const shared = { specifier: "./shared", sourceId: "/src/shared.ts", ast: parse("export function value() { return 1; }") };
  const modules = [shared];
  const imports = [
    { importerId: "/src/a.ts", specifier: "./shared", sourceId: "/src/shared.ts" },
    { importerId: "/src/b.ts", specifier: "./shared", sourceId: "/src/shared.ts" },
  ];

  expect(resolveLinkedSource("/src/a.ts", "./shared", modules, imports)).toBe(shared);
  expect(resolveLinkedSource("/src/b.ts", "./shared", modules, imports)).toBe(shared);
});

test("linker consumes a recursive graph with a shared transitive module", async () => {
  const sources: Record<string, string> = {
    "/src/a.ts": 'import { value } from "./shared"; export function runA() { return value(); }',
    "/src/b.ts": 'import { value } from "./shared"; export function runB() { return value(); }',
    "/src/shared.ts": "export function value() { return 7; }",
  };
  const resolutions: Record<string, string> = {
    "/src/entry.ts:./a": "/src/a.ts",
    "/src/entry.ts:./b": "/src/b.ts",
    "/src/a.ts:./shared": "/src/shared.ts",
    "/src/b.ts:./shared": "/src/shared.ts",
  };
  const entry = parse('import { runA } from "./a"; import { runB } from "./b"; runA(); runB();');
  const graph = await loadModuleGraph({
    entryId: "/src/entry.ts",
    entry,
    getImports: moduleImports,
    resolve: (importer, specifier) => resolutions[importer + ":" + specifier],
    readSource: (sourceId) => sources[sourceId],
    parseSource: (_sourceId, source) => parse(source),
  });
  const ctx = generateModules(entry, graph.modules, createContext(), "/src/entry.ts", graph.imports);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(4);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module resolver resolves extensionless paths relative to the importing file", () => {
  const existing = new Set(["/workspace/src/math.ts"]);
  expect(resolveModulePath(
    "/workspace/src/main.ts",
    "./math",
    (candidate) => existing.has(candidate),
  )).toBe("/workspace/src/math.ts");
});

test("module resolver discovers extensionless Node TypeScript modules and directory indexes", () => {
  const existing = new Set([
    "/workspace/src/esm.mts",
    "/workspace/src/common.cts",
    "/workspace/src/esm-index/index.mts",
    "/workspace/src/common-index/index.cts",
  ]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.ts", "./esm", exists))
    .toBe("/workspace/src/esm.mts");
  expect(resolveModulePath("/workspace/src/main.ts", "./common", exists))
    .toBe("/workspace/src/common.cts");
  expect(resolveModulePath("/workspace/src/main.ts", "./esm-index", exists))
    .toBe("/workspace/src/esm-index/index.mts");
  expect(resolveModulePath("/workspace/src/main.ts", "./common-index", exists))
    .toBe("/workspace/src/common-index/index.cts");
});

test("module resolver prefers Node module format matching the importer", () => {
  const existing = new Set([
    "/workspace/src/shared.mts",
    "/workspace/src/shared.cts",
    "/workspace/src/package/index.mts",
    "/workspace/src/package/index.cts",
  ]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.mts", "./shared", exists))
    .toBe("/workspace/src/shared.mts");
  expect(resolveModulePath("/workspace/src/main.cts", "./shared", exists))
    .toBe("/workspace/src/shared.cts");
  expect(resolveModulePath("/workspace/src/main.mts", "./package", exists))
    .toBe("/workspace/src/package/index.mts");
  expect(resolveModulePath("/workspace/src/main.cts", "./package", exists))
    .toBe("/workspace/src/package/index.cts");
});

test("module resolver maps JavaScript import extensions to TypeScript sources", () => {
  const existing = new Set(["/workspace/src/math.ts", "/workspace/src/view.tsx"]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.ts", "./math.js", exists))
    .toBe("/workspace/src/math.ts");
  expect(resolveModulePath("/workspace/src/main.ts", "./view.jsx", exists))
    .toBe("/workspace/src/view.tsx");
});

test("module resolver maps Node ESM and CommonJS extensions to TypeScript sources", () => {
  const existing = new Set(["/workspace/src/esm.mts", "/workspace/src/common.cts"]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.mts", "./esm.mjs", exists))
    .toBe("/workspace/src/esm.mts");
  expect(resolveModulePath("/workspace/src/main.cts", "./common.cjs", exists))
    .toBe("/workspace/src/common.cts");
});

test("module resolver prefers TypeScript Node extensions and falls back to JavaScript", () => {
  const existing = new Set([
    "/workspace/src/preferred.mts",
    "/workspace/src/preferred.mjs",
    "/workspace/src/runtime.mjs",
    "/workspace/src/runtime.cjs",
  ]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.mts", "./preferred.mjs", exists))
    .toBe("/workspace/src/preferred.mts");
  expect(resolveModulePath("/workspace/src/main.mts", "./runtime.mjs", exists))
    .toBe("/workspace/src/runtime.mjs");
  expect(resolveModulePath("/workspace/src/main.cts", "./runtime.cjs", exists))
    .toBe("/workspace/src/runtime.cjs");
});

test("module resolver resolves directory index modules", () => {
  const existing = new Set(["/workspace/src/shared/index.ts"]);
  expect(resolveModulePath(
    "/workspace/src/main.ts",
    "./shared",
    (candidate) => existing.has(candidate),
  )).toBe("/workspace/src/shared/index.ts");
});

test("module resolver keeps identical specifiers scoped to their importer", () => {
  const existing = new Set([
    "/workspace/src/a/shared.ts",
    "/workspace/src/b/shared.ts",
  ]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/a/main.ts", "./shared", exists))
    .toBe("/workspace/src/a/shared.ts");
  expect(resolveModulePath("/workspace/src/b/main.ts", "./shared", exists))
    .toBe("/workspace/src/b/shared.ts");
});


test("module resolver supports dotted extensionless files and directory names", () => {
  const existing = new Set([
    "/workspace/src/foo.test.ts",
    "/workspace/src/package.v2/index.ts",
  ]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.ts", "./foo.test", exists))
    .toBe("/workspace/src/foo.test.ts");
  expect(resolveModulePath("/workspace/src/main.ts", "./package.v2", exists))
    .toBe("/workspace/src/package.v2/index.ts");
});


test("module resolver prefers explicit files but honors trailing directory separators", () => {
  const existing = new Set([
    "/workspace/src/config.json",
    "/workspace/src/config.json/index.ts",
    "/workspace/src/config.json.ts",
  ]);
  const exists = (candidate: string) => existing.has(candidate);

  expect(resolveModulePath("/workspace/src/main.ts", "./config.json", exists))
    .toBe("/workspace/src/config.json");
  expect(resolveModulePath("/workspace/src/main.ts", "./config.json/", exists))
    .toBe("/workspace/src/config.json/index.ts");
});

test("module resolver prefers dotted source files over same-named directory indexes", () => {
  const existing = new Set([
    "/workspace/src/foo.test.ts",
    "/workspace/src/foo.test/index.ts",
  ]);

  expect(resolveModulePath(
    "/workspace/src/main.ts",
    "./foo.test",
    (candidate) => existing.has(candidate),
  )).toBe("/workspace/src/foo.test.ts");
});

test("module resolver resolves dotted directories when no explicit file exists", () => {
  const existing = new Set(["/workspace/src/package.v2/index.ts"]);

  expect(resolveModulePath(
    "/workspace/src/main.ts",
    "./package.v2",
    (candidate) => existing.has(candidate),
  )).toBe("/workspace/src/package.v2/index.ts");
});

test("module resolver leaves bare specifiers for plugin resolution", () => {
  expect(resolveModulePath(
    "/workspace/src/main.ts",
    "console",
    () => true,
  )).toBeUndefined();
});


test("module resolution rejects ambiguous explicit import edges and targets", () => {
  const first = { specifier: "./shared", sourceId: "/src/shared.ts", ast: parse("export function first() {}") };
  const second = { specifier: "./shared", sourceId: "/src/shared.ts", ast: parse("export function second() {}") };
  const edge = { importerId: "/src/main.ts", specifier: "./shared", sourceId: "/src/shared.ts" };

  expect(resolveLinkedSource("/src/main.ts", "./shared", [first, second], [edge])).toBeUndefined();
  expect(resolveLinkedSource("/src/main.ts", "./shared", [first], [edge, edge])).toBe(first);
});

test("explicit module graphs never fall back when an import edge is missing", () => {
  const unowned = { specifier: "./shared", ast: parse("export function unrelated() {}") };

  expect(resolveLinkedSource("/src/main.ts", "./shared", [unowned], [])).toBeUndefined();
});

test("module resolution falls back only to a unique unowned dependency", () => {
  const first = { specifier: "./shared", ast: parse("export function first() {}") };
  const second = { specifier: "./shared", ast: parse("export function second() {}") };

  expect(resolveLinkedSource("/src/main.ts", "./shared", [first])).toBe(first);
  expect(resolveLinkedSource("/src/main.ts", "./shared", [first, second])).toBeUndefined();
});

test("legacy module resolution never treats canonical modules as unowned fallbacks", () => {
  const canonical = {
    specifier: "./shared",
    sourceId: "/src/other/shared.ts",
    ast: parse("export function unrelated() {}"),
  };
  const unowned = {
    specifier: "./shared",
    ast: parse("export function expected() {}"),
  };

  expect(resolveLinkedSource(undefined, "./shared", [canonical, unowned])).toBe(unowned);
  expect(resolveLinkedSource(undefined, "./shared", [canonical])).toBeUndefined();
});
test("named imports lower numeric properties from exported const objects", () => {
  const ctx = link(
    'import { SyntaxKind } from "./syntax"; ' +
    'function isIdentifier(table, index) { return table.kinds[index] === SyntaxKind.Identifier; }',
    [{
      specifier: "./syntax",
      source: "export const SyntaxKind = { Identifier: 83 };",
    }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("native parser: imported function aliases preserve AstTable parameter layout metadata", () => {
  const entry = parseNativeSource('import { read } from "./ast"; const result = read(0, {});');
  const dependency = parseNativeSource("export function read(index: number, table: AstTable) { return index >= 0 && table.nextSiblings[index] === -1; }");
  const ctx = generateModules(
    entry,
    [{ specifier: "./ast", ast: dependency }],
    createContext(),
  );

  const original = ctx.funcSources.findIndex((source, index) =>
    source === dependency && ctx.funcOwnerSources[index] === dependency
  );
  const alias = ctx.funcSources.findIndex((source, index) =>
    source === dependency && ctx.funcOwnerSources[index] === entry
  );
  expect(original).toBeGreaterThanOrEqual(0);
  expect(alias).toBeGreaterThanOrEqual(0);
  const originalParameterStart = ctx.funcParamStarts[original];
  const aliasParameterStart = ctx.funcParamStarts[alias];
  expect(ctx.funcParamLayoutStates[originalParameterStart + 1]).toBe(PARAM_LAYOUT_AST_TABLE);
  expect(ctx.funcParamLayoutStates[aliasParameterStart + 1]).toBe(PARAM_LAYOUT_AST_TABLE);
  expect(ctx.funcParamLayoutIds[aliasParameterStart + 1]).toBe(ctx.funcParamLayoutIds[originalParameterStart + 1]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("linker materializes multi-declarator constants before resolving multiple named imports", () => {
  const ctx = link(
    'import { FIRST as left, SECOND as right } from "./values"; let result = left + right;',
    [{
      specifier: "./values",
      source: "const A = 1, B = 2; const C = 3; export const FIRST = A + C, SECOND = B + C;",
    }],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifierValues).toEqual(expect.arrayContaining([4, 5]));
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("namespace imports resolve identical public aliases from separate modules", () => {
  const ctx = link(
    'import * as first from "./first"; import * as second from "./second"; first.api(); second.api();',
    [
      {
        specifier: "./first",
        source: "function firstApi() { return 1; } export { firstApi as api };",
      },
      {
        specifier: "./second",
        source: "function secondApi() { return 2; } export { secondApi as api };",
      },
    ],
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(2);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
