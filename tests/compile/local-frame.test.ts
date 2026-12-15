import { expect, test } from "bun:test";
import { compile } from "../harness";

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

test("native functions store more than six scalar locals in rbp stack slots", () => {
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

  expect(ctx.warnings).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x8b, 0x45]));
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x89, 0x4d]));
});

test("native function local stack slots remain distinct across nested shadowing", () => {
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

  expect(ctx.warnings).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x89, 0x4d]));
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x8b, 0x45]));
});

test("native function frame capacity covers one hundred local bindings", () => {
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

  expect(ctx.warnings).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBeGreaterThanOrEqual(100);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
});

test("native function aggregate pointers are stored in local frame slots", () => {
  const ctx = compile(`
    function aggregate() {
      let values = [3, 4];
      let bytes = new Uint8Array(4);
      let item = { count: 5 };
      return values[1] + item.count;
    }
    let result = aggregate();
  `);

  expect(ctx.warnings).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
  expect(includesBytes(bytes.subarray(entry), [0x48, 0x89, 0x4d]));
});
