import { expect, test } from "bun:test";
import { compile } from "../harness";
test("function frame capacity counts local declarations rather than expression nodes", () => {
  const ctx = compile(`
    function compact() {
      let value = 1;
      return value + 2 + 3 + 4 + 5 + 6 + 7 + 8;
    }
    let result = compact();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBe(1);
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

test("function local array and object pointers can be read independently", () => {
  const array = compile(`
    function arrayValue() {
      let values = [3, 4];
      return values[1];
    }
    let result = arrayValue();
  `);
  expect(Array.from(array.warnings)).toEqual([]);

  const object = compile(`
    function objectValue() {
      let item = { count: 5 };
      return item.count;
    }
    let result = objectValue();
  `);
  expect(Array.from(object.warnings)).toEqual([]);
});

test("function array pointers use allocated register homes", () => {
  const ctx = compile([
    "function arrayValue() {",
    "  let values = [3, 4];",
    "  return values[1];",
    "}",
    "let result = arrayValue();",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(1);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(0);
});

test("function typed-array pointers use allocated register homes", () => {
  const ctx = compile([
    "function bytesValue() {",
    "  let bytes = new Uint8Array(4);",
    "  return 0;",
    "}",
    "let result = bytesValue();",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(1);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(0);
});

test("function object pointers use allocated register homes", () => {
  const ctx = compile([
    "function objectValue() {",
    "  let item = { count: 5 };",
    "  return item.count;",
    "}",
    "let result = objectValue();",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(1);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(0);
});

