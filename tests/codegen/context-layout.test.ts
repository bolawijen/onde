import { expect, test } from "bun:test";
import { createContext } from "../../src/node_modules/compiler/context";
import {
  COMPILER_CONTEXT_ARRAY_FIELDS,
  COMPILER_CONTEXT_FIELDS,
} from "../../src/node_modules/compiler/eval-property-access";

test("CompilerContext fallback fields match createContext slot order", () => {
  const ctx = createContext();
  expect(COMPILER_CONTEXT_FIELDS).toEqual(Object.keys(ctx));
  expect(new Set(COMPILER_CONTEXT_FIELDS).size).toBe(COMPILER_CONTEXT_FIELDS.length);
  for (const field of COMPILER_CONTEXT_ARRAY_FIELDS)
    expect(COMPILER_CONTEXT_FIELDS).toContain(field);
});

test("CompilerContext fallback marks every array-backed slot", () => {
  const ctx = createContext();
  const runtimeArrays = Object.entries(ctx)
    .filter(([, value]) => Array.isArray(value) || ArrayBuffer.isView(value))
    .map(([field]) => field);
  for (const field of runtimeArrays)
    expect(COMPILER_CONTEXT_ARRAY_FIELDS).toContain(field);
  for (const field of ["localNames", "returnJumps", "exceptionReturnJumps", "runtimeExceptionSavedRegisters"])
    expect(COMPILER_CONTEXT_ARRAY_FIELDS).toContain(field);
});
