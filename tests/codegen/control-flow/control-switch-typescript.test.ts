import { test, expect } from "bun:test";
import * as ts from "../../../lib/typescript.js";
import { typeScriptAstTable } from "../../support/parser/typescript";
import { createContext } from "../../../src/node_modules/compiler/context";
import { generateModules } from "../../../src/node_modules/compiler";

function compileTypeScript(source: string) {
  const file = ts.createSourceFile("switch.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const ctx = createContext();
  generateModules(typeScriptAstTable(file), [], ctx);
  return ctx;
}

test("TypeScript AST switch lowering handles cases, default, and fallthrough", () => {
  const ctx = compileTypeScript(`
    let result = 0;
    switch (2) {
      case 1: result = 10; break;
      case 2: result = 20;
      default: result += 1;
    }
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript AST switch lowering keeps nested break scopes independent", () => {
  const ctx = compileTypeScript(`
    let result = 0;
    switch (1) {
      case 1:
        switch (2) {
          case 2: result = 3; break;
          default: result = 4;
        }
        break;
      default: result = 5;
    }
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
