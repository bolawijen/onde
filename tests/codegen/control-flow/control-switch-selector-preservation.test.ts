import { expect, test } from "bun:test";
import { createContext, generateModules } from "../../../src/node_modules/compiler";
import { expr } from "../../../src/node_modules/compiler/eval";
import { collectFunctions } from "../../../src/node_modules/compiler/functions";
import { addImm, load, store, subImm } from "../../../src/node_modules/compiler/control-flow";
import { parse } from "../../harness";
import { functionReturnType } from "../../../src/node_modules/compiler/functions";
import { SyntaxKind } from "../../../src/node_modules/parser/syntax";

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
  const switchNode = table.kinds.findIndex((kind) => kind === SyntaxKind.SwitchStatement);
  const selector = table.firstChildren[switchNode];
  const clause = table.nextSiblings[selector];
  const caseExpression = table.firstChildren[clause];
  const ctx = createContext();

  expect(table.kinds[caseExpression]).toBe(SyntaxKind.CallExpression);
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

