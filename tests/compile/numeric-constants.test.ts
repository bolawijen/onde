import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readGlobalNameRegister, readIntern, readNumericConstant } from "../../node_modules/codegen/name";

test("top-level numeric constants do not consume variable registers", () => {
  const ctx = compile("const SYS_MMAP = 9; let result = SYS_MMAP;");
  const id = readIntern("SYS_MMAP", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readNumericConstant(id, ctx)).toBe(9);
  expect(readGlobalNameRegister(id, ctx)).toBeUndefined();
});

test("numeric constants are inlined when passed to function calls", () => {
  const ctx = compile("const RAX = 0; function identity(value) { return value; } let result = identity(RAX);");
  const id = readIntern("RAX", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(readNumericConstant(id, ctx)).toBe(0);
  expect(readGlobalNameRegister(id, ctx)).toBeUndefined();
  expect(ctx.callFuncs).toHaveLength(1);
  expect(ctx.currentParseContext!.identifiers![ctx.callFuncs[0]]).toBe(readIntern("identity", ctx));
});
