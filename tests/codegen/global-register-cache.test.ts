import { expect, test } from "bun:test";
import { compile } from "../harness";
import { Bytes } from "../../node_modules/bytes";
import { createContext, FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import {
  clearFunctionFrameLayout, createFunctionFrameLayout,
} from "../../node_modules/codegen/frame-layout";
import {
  assignmentDestination,
  nameValueRegister,
  updateNameByOne,
  variableDestination,
} from "../../node_modules/codegen/eval-storage";
import {
  NAME_VAR_COUNT, readGlobalNameRegister, readNameLocation, writeIntern, writeNameLocation,
} from "../../node_modules/codegen/name";
import { loadNameLocation, storeNameLocation } from "../../node_modules/codegen/local-storage";

function createSymbolContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}

function referencedGlobal() {
  const ctx = createSymbolContext();
  const name = writeIntern("shared", ctx);
  writeNameLocation(name, ctx);
  ctx.funcReferencedNameIds.push(name);
  return { ctx, name };
}

test("assignment to a function-referenced global uses scratch storage", () => {
  const { ctx, name } = referencedGlobal();
  expect(assignmentDestination(name, ctx)).toBe(10);
});

test("declaration of a function-referenced global uses scratch storage", () => {
  const { ctx, name } = referencedGlobal();
  expect(variableDestination(name, ctx)).toBe(10);
});

test("reading a function-referenced global loads into the scratch register", () => {
  const { ctx, name } = referencedGlobal();
  expect(nameValueRegister(name, 10, ctx)).toBe(10);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("increment of a function-referenced global updates its data slot", () => {
  const { ctx, name } = referencedGlobal();
  expect(updateNameByOne(name, true, ctx)).toBe(true);
  const bytes = Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length));
  expect(bytes.join(",")).toContain([0x49, 0x83, 0xc2, 1].join(","));
});

test("register-only globals skip redundant memory stores", () => {
  const ctx = createSymbolContext();
  ctx.flags |= FLAG_REGISTER_ONLY_GLOBALS;
  const name = writeIntern("cached", ctx);
  const location = writeNameLocation(name, ctx)!;
  const register = ctx.nameLocationRegisters[location];

  expect(register).toBe(12);
  expect(ctx.nameLocationOffsets[location]).toBe(-1);
  storeNameLocation(location, register, ctx);
  expect(ctx.instructs.length).toBe(0);
});

test("register-only globals fall back to memory after register exhaustion", () => {
  const ctx = createSymbolContext();
  ctx.flags |= FLAG_REGISTER_ONLY_GLOBALS;
  for (let index = 0; index < NAME_VAR_COUNT; index++)
    writeNameLocation(writeIntern("value" + index, ctx), ctx);
  const overflow = writeNameLocation(writeIntern("overflow", ctx), ctx)!;

  expect(ctx.nameLocationRegisters[overflow]).toBe(-1);
  expect(ctx.nameLocationOffsets[overflow]).toBeGreaterThanOrEqual(0);
});

test("cached global reads use the assigned register", () => {
  const ctx = createSymbolContext();
  const name = writeIntern("cached", ctx);
  const location = writeNameLocation(name, ctx)!;
  const register = ctx.nameLocationRegisters[location];

  expect(register).toBe(12);
  loadNameLocation(register, location, ctx);
  expect(ctx.instructs.length).toBe(0);
  loadNameLocation(0, location, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x4c, 0x89, 0xe0]);
});

test("a global read from a function permanently disables its register cache", () => {
  const ctx = createSymbolContext();
  const name = writeIntern("shared", ctx);
  const location = writeNameLocation(name, ctx)!;
  expect(ctx.nameLocationRegisters[location]).toBe(12);

  createFunctionFrameLayout(0, 0, 0, ctx);
  expect(readNameLocation(name, ctx)).toBe(location);
  clearFunctionFrameLayout(ctx);

  expect(readGlobalNameRegister(name, ctx)).toBeUndefined();
  expect(ctx.nameLocationRegisters[location]).toBe(-1);
});

test("overflow assignments leave both address scratch registers free for an identifier RHS", () => {
  const ctx = createSymbolContext();
  ctx.flags |= FLAG_REGISTER_ONLY_GLOBALS;
  for (let index = 0; index < NAME_VAR_COUNT; index++)
    writeNameLocation(writeIntern("value" + index, ctx), ctx);
  const id = writeIntern("overflow", ctx);
  writeNameLocation(id, ctx);
  expect(assignmentDestination(id, ctx)).toBe(0);
});

test("later reads of an assignment target keep its old register until the final store", () => {
  for (const expression of ["(x * 2 + x) | 0", "y - x", "(y + (x * 2))"]) {
    const ctx = compile("let x = 3; let y = 7; x = " + expression + ";",
      { flags: FLAG_REGISTER_ONLY_GLOBALS });
    const end = ctx.instructs.length;
    // mov r12, rax
    expect(Array.from(ctx.instructs.buffer.subarray(end - 3, end))).toEqual([0x49, 0x89, 0xc4]);
  }
});
