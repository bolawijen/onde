import { test, expect } from "bun:test";
import * as ts from "../../../lib/typescript.js";
import { typeScriptAstTable } from "../../../src/parser/typescript";
import { createContext } from "../../../src/codegen/context";
import { generateModules } from "../../../src/codegen";

function lower(source: string) {
  const file = ts.createSourceFile("iteration.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const ctx = createContext();
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  return ctx;
}

test("TypeScript for-of lowers array values and string characters", () => {
  lower('for (const value of [1, 2, 3]) { console.log("item"); }');
  lower('for (const value of "abc") { console.log("item"); }');
});

test("TypeScript for-of supports break and continue scopes", () => {
  lower('for (const value of [1, 2, 3]) { if (value == 2) break; }');
  lower('for (const value of [1, 2, 3]) { if (value == 2) continue; }');
});

test("TypeScript for-in lowers object keys and array indices", () => {
  lower('for (const key in { a: 1, b: 2 }) { console.log(key); }');
  lower('for (const key in ["a", "b", "c"]) { console.log(key); }');
});

test("TypeScript for-in supports break and continue scopes", () => {
  lower('for (const key in { a: 1, b: 2 }) { break; }');
  lower('for (const key in { a: 1, b: 2 }) { continue; }');
});
