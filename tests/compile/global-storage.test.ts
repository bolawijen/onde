import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readGlobalNameOffset, readGlobalNameRegister, readIntern } from "../../node_modules/codegen/name";

function globalOffset(ctx: ReturnType<typeof compile>, name: string): number {
  const id = readIntern(name, ctx);
  const offset = readGlobalNameOffset(id, ctx);
  if (id < 0 || offset === undefined)
    throw new Error(`global "${name}" has no identifier data offset`);
  return offset;
}

function addressableOffsetCount(ctx: ReturnType<typeof compile>): number {
  const offsets: number[] = [];
  for (const id of ctx.currentParseContext!.identifiers!) {
    const offset = readGlobalNameOffset(id, ctx);
    if (offset !== undefined && offsets.indexOf(offset) === -1) offsets.push(offset);
  }
  return offsets.length;
}

function globalRegisterCount(ctx: ReturnType<typeof compile>): number {
  const seen: number[] = [];
  let count = 0;
  for (const id of ctx.currentParseContext!.identifiers!) {
    if (seen.includes(id)) continue;
    seen.push(id);
    if (readGlobalNameRegister(id, ctx) !== undefined) count++;
  }
  return count;
}

test("global variables beyond six register aliases use addressable data slots", () => {
  const declarations = Array.from({ length: 8 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet result = global7;`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(addressableOffsetCount(ctx)).toBe(9);
  expect(globalRegisterCount(ctx)).toBe(6);
  expect(addressableOffsetCount(ctx)).toBe(9);
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "global7"));
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "result"));
});

test("global arrays beyond six register aliases reload their data-slot pointer", () => {
  const declarations = Array.from({ length: 7 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet values = [3, 4];\nlet result = values[1];`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(addressableOffsetCount(ctx)).toBe(9);
  expect(globalRegisterCount(ctx)).toBe(6);
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "values"));
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "result"));
});

test("global object pointers beyond six register aliases use data slots", () => {
  const declarations = Array.from({ length: 7 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet value = { count: 4 };\nlet result = value.count;`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(addressableOffsetCount(ctx)).toBe(9);
  expect(globalRegisterCount(ctx)).toBe(6);
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "value"));
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "result"));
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
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(addressableOffsetCount(ctx)).toBe(1);
  expect(ctx.patchIndexes.filter((offset) => offset === globalOffset(ctx, "shared")).length).toBeGreaterThanOrEqual(3);
});

test("global typed-array pointers beyond six register aliases use data slots", () => {
  const declarations = Array.from({ length: 7 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet bytes = new Uint8Array(4);\nlet result = bytes[0];`);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(addressableOffsetCount(ctx)).toBe(9);
  expect(globalRegisterCount(ctx)).toBe(6);
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "bytes"));
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "result"));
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
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(addressableOffsetCount(ctx)).toBe(2);
  expect(ctx.patchIndexes).toContain(globalOffset(ctx, "count"));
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
  const slotOffset = globalOffset(ctx, "global5");
  expect(ctx.patchIndexes.filter((offset) => offset === slotOffset).length).toBeGreaterThanOrEqual(2);
});
