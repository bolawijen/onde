import { expect, test } from "bun:test";
import {
  createGlobalSymbolTable, ensureGlobalSymbol, defineGlobalFunction,
  globalFunctionOffset, globalFunctionParameterCount, globalFunctionParameterRegister,
  recordGlobalFunctionReference, patchGlobalFunctionReferences,
  firstUnresolvedGlobalSymbol,
} from "../../node_modules/symbols";

test("global symbol columns store identity, kind, and code offset separately", () => {
  const symbols = createGlobalSymbolTable();
  const symbol = ensureGlobalSymbol(17, symbols);

  expect(symbols.nameIds).toEqual([17]);
  expect(symbols.kinds).toEqual([0]);
  expect(symbols.codeOffsets).toEqual([-1]);
  expect(globalFunctionOffset(symbol, symbols)).toBeUndefined();
});

test("global function definition resolves every recorded call operand", () => {
  const symbols = createGlobalSymbolTable();
  const symbol = ensureGlobalSymbol(23, symbols);
  const patched: number[][] = [];
  recordGlobalFunctionReference(symbol, 4, 0, symbols);
  recordGlobalFunctionReference(symbol, 19, 0, symbols);

  defineGlobalFunction(23, 48, [], symbols);
  patchGlobalFunctionReferences(symbol, 48, symbols,
    (operand, target) => patched.push([operand, target]));

  expect(globalFunctionOffset(symbol, symbols)).toBe(48);
  expect(patched).toEqual([[4, 48], [19, 48]]);
  expect(symbols.referenceSymbols).toEqual([-1, -1]);
  expect(firstUnresolvedGlobalSymbol(symbols)).toBeUndefined();
});

test("unresolved global function references remain discoverable", () => {
  const symbols = createGlobalSymbolTable();
  const symbol = ensureGlobalSymbol(31, symbols);
  recordGlobalFunctionReference(symbol, 7, 0, symbols);

  expect(firstUnresolvedGlobalSymbol(symbols)).toBe(symbol);
});

test("global symbol table rejects a duplicate function definition", () => {
  const symbols = createGlobalSymbolTable();
  defineGlobalFunction(41, 10, [], symbols);

  expect(() => defineGlobalFunction(41, 20, [], symbols)).toThrow("duplicate global function declaration");
});

test("global function parameter identity and register are stored in separate columns", () => {
  const symbols = createGlobalSymbolTable();
  const symbol = defineGlobalFunction(53, 72, [61, 62], symbols);

  expect(globalFunctionParameterCount(symbol, symbols)).toBe(2);
  expect(symbols.parameterNameIds).toEqual([61, 62]);
  expect(symbols.parameterRegisters).toEqual([7, 6]);
  expect(globalFunctionParameterRegister(symbol, 61, symbols)).toBe(7);
  expect(globalFunctionParameterRegister(symbol, 62, symbols)).toBe(6);
});

test("global function patching rejects a deferred call with the wrong argument count", () => {
  const symbols = createGlobalSymbolTable();
  const symbol = ensureGlobalSymbol(71, symbols);
  recordGlobalFunctionReference(symbol, 8, 0, symbols);

  defineGlobalFunction(71, 24, [72], symbols);
  expect(() => patchGlobalFunctionReferences(symbol, 24, symbols, () => {}))
    .toThrow("function argument count mismatch");
});
