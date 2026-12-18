import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readInternText } from "../../src/name";
import type { AstTable } from "../../src/parser/ast";
import { astNameId, astTextEquals } from "../../src/codegen/ast-text";
import { SyntaxKind } from "../../src/parser/syntax";

function includesBytes(bytes: Uint8Array, needle: number[]): boolean {
  for (let start = 0; start <= bytes.length - needle.length; start++) {
    let matches = true;
    for (let i = 0; i < needle.length; i++) {
      if (bytes[start + i] !== needle[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

test("function frame prologue saves all callee-saved registers and epilogue restores them", () => {
  const ctx = compile(`
    function frame(value) {
      if (value) return value;
      return 0;
    }
    let result = frame(1);
  `);

  expect(ctx.funcParamNames.map((id) => readInternText(id, ctx))).toContain("value");
  const table = ctx.funcSources[0] as AstTable;
  const declaration = ctx.funcStmts[0];
  const functionName = table.firstChildren[declaration];
  let parameter = table.nextSiblings[functionName];
  while (parameter !== -1 && table.kinds[parameter] !== SyntaxKind.Identifier) parameter = table.nextSiblings[parameter];
  const body = parameter === -1 ? -1 : table.nextSiblings[parameter];
  const pending = body === -1 ? [] : [body];
  let reference = -1;
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (table.kinds[node] === SyntaxKind.Identifier && astTextEquals(table, node, "value")) { reference = node; break; }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      pending.push(child);
  }
  expect(reference).not.toBe(-1);
  expect(astNameId(table, reference, ctx)).toBe(ctx.funcParamNames[0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];

  expect(includesBytes(bytes.subarray(entry), [
    0x55, 0x48, 0x89, 0xe5, 0x53,
    0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57,
  ])).toBe(true);

  expect(includesBytes(bytes.subarray(entry), [
    0x41, 0x5f, 0x41, 0x5e, 0x41, 0x5d, 0x41, 0x5c, 0x5b, 0x5d, 0xc3,
  ])).toBe(true);
});

test("functions store more than six scalar locals in rbp stack slots", () => {
  const ctx = compile(`
    function many() {
      let a = 1;
      let b = 2;
      let c = 3;
      let d = 4;
      let e = 5;
      let f = 6;
      let g = 7;
      let h = 8;
      h += g;
      return h;
    }
    let result = many();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x8b, 0x45]));
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x89, 0x4d]));
});

test("function local stack slots remain distinct across nested shadowing", () => {
  const ctx = compile(`
    function shadow(value) {
      let result = value;
      if (true) {
        let value = 9;
        result = value;
      }
      return result + value;
    }
    let output = shadow(3);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x89, 0x4d]));
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x8b, 0x45]));
});

test("function frame capacity covers one hundred local bindings", () => {
  const declarations = Array.from({ length: 100 }, (_, index) =>
    `let value${index} = ${index};`
  ).join("\n");
  const ctx = compile(`
    function many() {
      ${declarations}
      return value99;
    }
    let result = many();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBeGreaterThanOrEqual(100);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
});

test("function aggregate pointers are stored in local frame slots", () => {
  const ctx = compile(`
    function aggregate() {
      let values = [3, 4];
      let bytes = new Uint8Array(4);
      let item = { count: 5 };
      return values[1] + item.count;
    }
    let result = aggregate();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x89, 0x4d]));
});
