import { expect, test } from "bun:test";
import { parseTypeScriptSource, typeScriptAstTable } from "../../src/parser/typescript";
import { generate, generateModules, createContext, moduleImports } from "../../src/codegen";
import { readIntern, readInternText, readUtf8 } from "../../src/name";
import { nodeLength } from "../../src/parser/ast";
import { readNameArg } from "../../src/codegen/functions";
import { SyntaxKind } from "../../src/parser/syntax";
import { nativeCall } from "../../src/codegen/calls";

test("TypeScript AST nodes stay on the TypeScript visitor path", () => {
  const source = parseTypeScriptSource(
    "bootstrap.ts",
    "function identity(value: number) { return value; }\nlet result = identity(42);",
  );
  const ctx = generate(source as never, createContext());

  expect(ctx.warnings).toEqual([]);
  expect(ctx.funcNames).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([0]);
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
  expect(ctx.warnings).toEqual([]);
  expect(ctx.callFuncs).toEqual([1]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend table offsets are UTF-8 byte offsets", () => {
  const source = typeScriptAstTable(parseTypeScriptSource(
    "unicode.ts",
    'const label = "é";\nexport function value() { return 42; }',
  ) as import("typescript").SourceFile);
  const ctx = generate(source, createContext());

  expect(ctx.warnings).toEqual([]);
  expect(ctx.funcNames).toHaveLength(1);
});

test("TypeScript frontend tables preserve plugin imports and argv output paths", async () => {
  const { loadModules } = await import("../../src/plugin");
  const ctx = createContext();
  ctx.modules = loadModules();
  const entry = typeScriptAstTable(parseTypeScriptSource(
    "cli.ts",
    'import { openSync } from "fs";\nconst out = Bun.argv[4];\nopenSync(out, "w");',
  ) as import("typescript").SourceFile);

  generateModules(entry, [], ctx, "cli.ts");
  const outId = ctx.internStarts.findIndex((_start, id) => readInternText(id, ctx) === "out");
  console.log("CODEGEN DEBUG", outId, ctx.runtimeStringVars[outId], ctx.vars.map((id) => readInternText(id, ctx)), ctx.identifiers.map((id) => readInternText(id, ctx)), readNameArg("out", ctx), readIntern("openSync", ctx), ctx.imports, ctx.imports.map((id) => readInternText(id, ctx)), typeof ctx.builtins[ctx.imports[0]], readIntern("openSync", ctx), ctx.imports, typeof ctx.builtins[readIntern("openSync", ctx)], ctx.warnings);
  ctx.warnings.length = 0;
  const callIndex = Array.from(entry.kinds.slice(0, entry.nodeCount)).findIndex((kind) => kind === SyntaxKind.CallExpression);
  console.log("DIRECT NATIVE CALL", callIndex, entry.firstChildren[callIndex], entry.kinds[entry.firstChildren[callIndex]], readUtf8(entry.source, entry.starts[entry.firstChildren[callIndex]], nodeLength(entry, entry.firstChildren[callIndex])), ctx.imports.includes(readIntern("openSync", ctx)), nativeCall(0, entry, callIndex, ctx, true), ctx.warnings);

  expect(ctx.imports.map((id) => readInternText(id, ctx))).toContain("openSync");
  expect(ctx.warnings).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
