import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

test("top-level numeric constants do not consume variable registers", () => {
  const ctx = compile("const SYS_MMAP = 9; let result = SYS_MMAP;");
  const id = readIntern("SYS_MMAP", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.constantIds).toContain(id);
  expect(ctx.constantValues[ctx.constantIds.indexOf(id)]).toBe(9);
  expect(ctx.vars).not.toContain(id);
});

test("numeric constants are inlined when passed to function calls", () => {
  const ctx = compile("const RAX = 0; function identity(value) { return value; } let result = identity(RAX);");
  const id = readIntern("RAX", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.constantIds).toContain(id);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.vars).not.toContain(id);
});
