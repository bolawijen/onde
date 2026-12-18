import { expect, test } from "bun:test";
import * as ts from "../../../lib/typescript.js";
import { createContext, generateModules } from "../../../src/codegen";
import { expr } from "../../../src/codegen/eval";
import { collectFunctions } from "../../../src/codegen/functions";
import { visit } from "../../../src/codegen/codegen";
import { addImm, load, store, subImm } from "../../../src/codegen/control-flow";
import { parse } from "../../harness";
import { functionReturnType } from "../../../src/codegen/functions";
import { typeScriptAstTable } from "../../../src/parser/typescript";
import { SyntaxKind } from "../../../src/parser/syntax";

function containsSequence(source: ArrayLike<number>, sequence: ArrayLike<number>): boolean {
  for (let start = 0; start <= source.length - sequence.length; start++) {
    let matches = true;
    for (let offset = 0; offset < sequence.length; offset++) {
      if (source[start + offset] !== sequence[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

function expectSwitchSelectorSpill(instructions: Uint8Array): void {
  const spill = createContext();
  subImm(4, 16, spill);
  store(4, 0, 10, spill);

  const restore = createContext();
  load(10, 4, 0, restore);
  addImm(4, 16, restore);

  expect(containsSequence(instructions, spill.instructs.buffer.subarray(0, spill.instructs.length))).toBe(true);
  expect(containsSequence(instructions, restore.instructs.buffer.subarray(0, restore.instructs.length))).toBe(true);
}

test("packed switch case call expressions remain direct runtime calls", () => {
  const table = parse(`
    function nextCase(): number { return 22; }
    let selector = 21;
    switch (selector) { case nextCase(): break; }
  `);
  const switchNode = table.kinds.findIndex((kind) => kind === ts.SyntaxKind.SwitchStatement);
  const selector = table.firstChildren[switchNode];
  const caseBlock = table.nextSiblings[selector];
  const clause = table.firstChildren[caseBlock];
  const caseExpression = table.firstChildren[clause];
  const ctx = createContext();

  expect(table.kinds[caseExpression]).toBe(ts.SyntaxKind.CallExpression);
  collectFunctions(table, ctx);
  expect(expr(11, table, ctx, caseExpression)).toBe(true);
  expect(ctx.callFuncs).toHaveLength(1);
});

test("native switch preserves its selector while lowering arithmetic and call case labels", () => {
  const table = parse(`
    function nextCase(): number { return 22; }
    let selector = 21;
    switch (selector) {
      case selector + 1: break;
      case nextCase(): break;
    }
  `);
  const ctx = createContext();
  const declaration = table.kinds.findIndex((kind) => kind === SyntaxKind.FunctionDeclaration);
  expect(functionReturnType(table, declaration)).toBe("number");

  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBe(1);
  expectSwitchSelectorSpill(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
});

test("TypeScript switch preserves its selector while lowering arithmetic and call case labels", () => {
  const source = ts.createSourceFile(
    "switch-selector.ts",
    `
      function nextCase(): number { return 22; }
      let selector = 21;
      switch (selector) {
        case selector + 1: break;
        case nextCase(): break;
      }
    `,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const ctx = createContext();
  const packed = typeScriptAstTable(source);
  const declaration = packed.kinds.findIndex((kind) => kind === SyntaxKind.FunctionDeclaration);
  expect(functionReturnType(packed, declaration)).toBe("number");

  visit(0, source, ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBe(1);
  expectSwitchSelectorSpill(ctx.instructs);
});
