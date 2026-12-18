import { expect, test } from "bun:test";
import * as ts from "../../../lib/typescript.js";
import { createContext, generateModules } from "../../../src/codegen";
import { visit } from "../../../src/codegen/codegen";
import { addImm, load, store, subImm } from "../../../src/codegen/control-flow";
import { parse } from "../../harness";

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

  visit(0, source, ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBe(1);
  expectSwitchSelectorSpill(ctx.instructs);
});
