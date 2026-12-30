import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { createFunctionFrameLayout } from "../../node_modules/codegen/frame-layout";
import {
  assignmentDestination,
  nameValueRegister,
  readNameLocation,
  updateNameByOne,
  variableDestination,
} from "../../node_modules/codegen/eval-storage";
import { readGlobalNameRegister, writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { loadNameLocation } from "../../node_modules/codegen/local-storage";

function referencedGlobal() {
  const ctx = createContext();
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

test("cached global reads use the assigned register", () => {
  const ctx = createContext();
  const name = writeIntern("cached", ctx);
  const location = writeNameLocation(name, ctx)!;
  const register = ctx.nameLocationRegisters[location];

  expect(register).toBe(12);
  loadNameLocation(register, location, undefined, ctx);
  expect(ctx.instructs.length).toBe(0);
  loadNameLocation(0, location, undefined, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length)))
    .toEqual([0x4c, 0x89, 0xe0]);
});

test("a global read from a function permanently disables its register cache", () => {
  const ctx = createContext();
  const name = writeIntern("shared", ctx);
  const location = writeNameLocation(name, ctx)!;
  expect(ctx.nameLocationRegisters[location]).toBe(12);

  ctx.functionFrame = createFunctionFrameLayout(0, 0);
  expect(readNameLocation(name, ctx)).toBe(location);
  ctx.functionFrame = null;

  expect(readGlobalNameRegister(name, ctx)).toBeUndefined();
  expect(ctx.nameLocationRegisters[location]).toBe(-1);
});
