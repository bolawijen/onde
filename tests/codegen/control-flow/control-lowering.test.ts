import { test, expect } from "bun:test";
import { compile } from "../../harness";
import * as ts from "../../../lib/typescript.js";
import { typeScriptAstTable } from "../../support/parser/typescript";
import { createContext } from "../../../src/codegen/context";
import { leaScaleAdd } from "../../../src/codegen/control-flow";
import { generateModules } from "../../../src/codegen";
import { visit } from "../../../src/codegen/codegen";

test("scaled LEA sets REX.X for extended arithmetic registers", () => {
  const ctx = createContext();
  leaScaleAdd(10, 2, ctx);
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toEqual([0x4f, 0x8d, 0x14, 0x52]);
});

function expectLowered(source: string) {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
}

test("arithmetic expressions lower", () => {
  expectLowered("let a = 6; let b = 7; let c = a * b + 3;");
});

test("if branches lower", () => {
  expectLowered("let value = 7; if (value > 3) value = 9; else value = 1;");
});

test("logical short-circuit conditions lower", () => {
  expectLowered("let a = 1; let b = 2; if (a == 1 && b == 2) a = 3;");
  expectLowered("let a = 0; if (a || true) a = 1;");
});

test("unsupported if conditions discard partial short-circuit code", () => {
  const baseline = compile("let a = 1;");
  const unsupported = compile("let a = 1; if ((a + 1) && missing()) a = 2;");
  expect(unsupported.instructs).toEqual(baseline.instructs);
  expect(unsupported.warnings.size).toBeGreaterThan(0);
});

test("TypeScript AST unsupported short-circuit conditions roll back partial code", () => {
  function compileTypeScript(source: string) {
    const file = ts.createSourceFile("condition.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const ctx = createContext();
    generateModules(typeScriptAstTable(file), [], ctx);
    return ctx;
  }

  const baseline = compileTypeScript("let a = 1;");
  const unsupported = compileTypeScript("let a = 1; if ((a + 1) && missing()) a = 2;");

  expect(unsupported.instructs).toEqual(baseline.instructs);
  expect(unsupported.warnings.size).toBeGreaterThan(0);
});

test("TypeScript AST if conditions lower truthy binary values", () => {
  const file = ts.createSourceFile(
    "condition.ts",
    "let value = 1; if (value + 1) { value = 2; }",
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const ctx = createContext();
  visit(0, file, ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("conditional expressions lower", () => {
  expectLowered("const check = 1; const value = check === 1 ? 23 : 42;");
});

test("for loops lower", () => {
  expectLowered("for (let i = 0; i < 3; i++) { let value = i; }");
});

test("switch clauses lower", () => {
  const source = "let result = 0; switch (2) { case 1: result = 10; break; case 2: result = 20; default: result += 1; }";
  const file = ts.createSourceFile("switch.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const ctx = createContext();
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
