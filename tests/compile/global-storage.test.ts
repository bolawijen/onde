import { expect, test } from "bun:test";
import { compile } from "../harness";

test("global variables beyond six register aliases use addressable data slots", () => {
  const declarations = Array.from({ length: 8 }, (_value, index) => `let global${index} = ${index};`).join("\n");
  const ctx = compile(`${declarations}\nlet result = global7;`);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.globalNameIds).toHaveLength(9);
  expect(ctx.globalOffsets).toHaveLength(9);
  expect(ctx.vars).toHaveLength(6);
  expect(new Set(ctx.globalOffsets).size).toBe(9);
  expect(ctx.patchIndexes).toContain(ctx.globalOffsets[7]);
  expect(ctx.patchIndexes).toContain(ctx.globalOffsets[8]);
});
