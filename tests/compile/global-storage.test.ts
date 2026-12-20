import { expect, test } from "bun:test";
import { compile } from "../harness";

test("global variables beyond six register aliases use addressable data slots", () => {
  const declarations = Array.from({ length: 8 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet result = global7;`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifiers).toHaveLength(9);
  expect(ctx.identifierOffsets).toHaveLength(9);
  expect(ctx.vars).toHaveLength(6);
  expect(new Set(ctx.identifierOffsets).size).toBe(9);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[7]);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[8]);
});

test("global arrays beyond six register aliases reload their data-slot pointer", () => {
  const declarations = Array.from({ length: 7 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet values = [3, 4];\nlet result = values[1];`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifiers).toHaveLength(9);
  expect(ctx.vars).toHaveLength(6);
  expect(ctx.identifierOffsets).toHaveLength(9);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[7]);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[8]);
});

test("global object pointers beyond six register aliases use data slots", () => {
  const declarations = Array.from({ length: 7 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet value = { count: 4 };\nlet result = value.count;`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifiers).toHaveLength(9);
  expect(ctx.vars).toHaveLength(6);
  expect(ctx.identifierOffsets).toHaveLength(9);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[7]);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[8]);
});

test("functions read and update module globals through data slots", () => {
  const ctx = compile(`
    let shared = 1;
    function update() {
      shared = 2;
      let copy = shared;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifiers).toHaveLength(1);
  expect(ctx.identifierOffsets).toHaveLength(1);
  expect(ctx.patchIndexes.filter((offset) => offset === ctx.identifierOffsets[0]).length).toBeGreaterThanOrEqual(3);
});

test("global typed-array pointers beyond six register aliases use data slots", () => {
  const declarations = Array.from({ length: 7 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet bytes = new Uint8Array(4);\nlet result = bytes[0];`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifiers).toHaveLength(9);
  expect(ctx.vars).toHaveLength(6);
  expect(ctx.identifierOffsets).toHaveLength(9);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[7]);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[8]);
});

test("function mutations read and write module globals through data slots", () => {
  const ctx = compile(`
    let count = 1;
    function update() {
      count += 2;
      count++;
    }
    update();
    let result = count;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.identifiers).toHaveLength(2);
  expect(ctx.identifierOffsets).toHaveLength(2);
  expect(ctx.patchIndexes).toContain(ctx.identifierOffsets[0]);
});

test("functions do not use rbp's module-global cache while rbp is the frame pointer", () => {
  const declarations = Array.from({ length: 6 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`
    ${declarations}
    function update() {
      global5 += 1;
      return global5;
    }
    let result = update();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const globalOffset = ctx.identifierOffsets[5];
  expect(ctx.patchIndexes.filter((offset) => offset === globalOffset).length).toBeGreaterThanOrEqual(2);
});
