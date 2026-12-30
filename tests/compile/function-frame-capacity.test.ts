import { expect, test } from "bun:test";
import { NAME_LOCATION_REGISTER } from "../../node_modules/codegen/name";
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
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0xf0, 0x48, 0x81, 0x2d]);
  const prologue = bytes.findIndex((value, index) =>
    index >= entry && value === 0x55 && bytes[index + 1] === 0x48 &&
    bytes[index + 2] === 0x89 && bytes[index + 3] === 0xe5);
  expect(prologue).toBeGreaterThan(entry);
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
  expect(ctx.nameLocationKinds[0]).toBe(NAME_LOCATION_REGISTER);
  expect(ctx.nameLocationRegisters[0]).toBe(3);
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
  expect(ctx.nameLocationKinds[0]).toBe(NAME_LOCATION_REGISTER);
  expect(ctx.nameLocationRegisters[0]).toBe(3);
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
  expect(ctx.nameLocationKinds[0]).toBe(NAME_LOCATION_REGISTER);
  expect(ctx.nameLocationRegisters[0]).toBe(3);
});


test("successive function locals reuse a dead parameter and avoid frame spills", () => {
  const ctx = compile(`
    function chain(seed: number) {
      let a = seed + 1; let b = a + 1; let c = b + 1;
      let d = c + 1; let e = d + 1; let f = e + 1;
      return f;
    }
  `);
  expect(ctx.nameLocationKinds).toEqual(Array(7).fill(NAME_LOCATION_REGISTER));
  expect(ctx.nameLocationRegisters).toEqual([3, 12, 3, 12, 3, 12, 3]);
});

test("function loop inputs remain live across the backedge after earlier homes expire", () => {
  const ctx = compile(`
    function accumulate(seed: number) {
      let a = seed + 1; let b = a + 1; let c = b + 1;
      let sum = 0;
      for (let i = 0; i < 5; i++) {
        sum = sum + c;
        let next = sum + 1;
        sum = next;
      }
      return sum;
    }
  `);
  expect(ctx.nameLocationKinds).toEqual(Array(7).fill(NAME_LOCATION_REGISTER));
  expect(new Set(ctx.nameLocationRegisters.slice(3)).size).toBe(4);
});
