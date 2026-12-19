import { test, expect } from "bun:test";
import { parse } from "../harness";
import { ARG_STRING, readArgKind, readArgString } from "../../node_modules/codegen/args";
import { loadModules } from "../../plugin";
import { modules as apiModules } from "../../node_modules/global/index";
import { createContext } from "../../node_modules/codegen/context";
import * as codegen from "../../node_modules/global/index/compiler";
import { SyntaxKind } from "../../node_modules/global/index/parser/syntax";
import { evalSourceString } from "../../node_modules/codegen/tables";

function compileWithPlugins(source: string) {
  const ctx = createContext();
  ctx.modules = loadModules(apiModules);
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
    'if (c == 104) console.log(msg);',
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readArgKind(0, 0, ctx)).toBe(ARG_STRING);
  expect(readArgString(0, 0, ctx)).toBe("hello onde from arena\n");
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
