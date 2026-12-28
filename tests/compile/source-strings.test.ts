import { test, expect } from "bun:test";
import { parse } from "../harness";
import { ARG_STRING, readArgKind, readArgString } from "../../node_modules/codegen/args";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";
import { createContext } from "../../node_modules/codegen/context";
import * as codegen from "../../node_modules/codegen";
import { SyntaxKind } from "../../node_modules/syntax";
import { evalSourceString } from "../../node_modules/codegen/tables";
import { writeIntern } from "../../node_modules/codegen/name";

const apiModules = loadModules(moduleDefinitions);

function compileWithPlugins(source: string) {
  const ctx = createContext();
  ctx.modules = apiModules;
  return codegen.generate(parse(source), ctx);
}


test("source template evaluator resolves native spans using compile-time bindings", () => {
  const ctx = compileWithPlugins('const who = "onde";');
  const ast = parse('const msg = `hello ${who} from arena\\n`;');
  const template = ast.kinds.findIndex((kind) => kind === SyntaxKind.TemplateExpression);
  expect(template).toBeGreaterThan(0);
  expect(evalSourceString(ast, template, ctx)).toBe("hello onde from arena\n");
});

test("source call folds chained compile-time string concatenation", () => {
  const ctx = compileWithPlugins([
    'const a = "hello ";',
    'const b = "from ";',
    'const c = "onde ";',
    'const d = "arena showdown!\\n";',
    'console.log(a + b + c + d);',
  ].join("\n"));

  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello from onde arena showdown!\n");
});

test("source template Arena case folds interpolation, indexing, and conditional call", () => {
  const ctx = compileWithPlugins([
    "// Compile-time template folding plus a single-character string index.",
    'const who = "onde";',
    'const msg = `hello ${who} from arena\\n`;',
    'const c = msg[0];',
    'if (c == "h") console.log(msg);',
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello onde from arena\n");
});

test("source concatenation result remains a string and exposes its length", () => {
  const ctx = compileWithPlugins([
    'const left = "hello ";',
    'const right = "onde";',
    "const result = left + right;",
    "console.log(result);",
    "const size = result.length;",
    "process.exit(size);",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello onde");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source template result remains a string and exposes its length", () => {
  const ctx = compileWithPlugins([
    'const who = "Onde";',
    "const result = `hello ${who}`;",
    "console.log(result);",
    "const size = result.length;",
    "process.exit(size);",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello Onde");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("constant string indexing produces a one-character string", () => {
  const ctx = compileWithPlugins([
    'const word = "native";',
    "const result = word[0];",
    "console.log(result);",
    "const size = result.length;",
    "process.exit(size);",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("n");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("source templates stringify runtime integer interpolations", () => {
  const ctx = compileWithPlugins([
    "let offset = 42;",
    "let message = `offset ${offset}`;",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global String.fromCharCode folds constant code units and surrogate pairs", () => {
  const ctx = compileWithPlugins([
    "const value = String.fromCharCode(65, 0xd83d, 0xde00);",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global String.fromCharCode accepts runtime integer code units", () => {
  const ctx = compileWithPlugins([
    "let code = 65;",
    "const value = String.fromCharCode(code);",
  ].join("\n"));
  const valueId = writeIntern("value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.runtimeStringVars[valueId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("global String.fromCharCode joins runtime surrogate pairs", () => {
  const ctx = compileWithPlugins([
    "let high = 0xd83d;",
    "let low = 0xde00;",
    "const value = String.fromCharCode(high, low);",
  ].join("\n"));
  const valueId = writeIntern("value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.runtimeStringVars[valueId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source string methods fold startsWith, includes, and endsWith on const bindings", () => {
  const ctx = compileWithPlugins(`
    const value = "native compiler arena";
    const starts = value.startsWith("native");
    const contains = value.includes("compiler");
    const ends = value.endsWith("arena");
    if (starts && contains && ends) {
      const result = 1;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source string methods fold false results on const bindings", () => {
  const ctx = compileWithPlugins(`
    const value = "native compiler arena";
    const starts = value.startsWith("missing");
    const contains = value.includes("missing");
    const ends = value.endsWith("missing");
    if (!starts && !contains && !ends) {
      const result = 1;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
