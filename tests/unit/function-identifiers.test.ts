import { expect, test } from "bun:test";
import { getUint32 } from "../../node_modules/bytes/access";
import { call, ret } from "../../node_modules/codegen/control-flow";
import { createContext } from "../../node_modules/codegen/context";
import {
  ensureIdentifierIndex, IDENTIFIER_KIND_FUNCTION, IDENTIFIER_KIND_UNRESOLVED_FUNCTION,
} from "../../node_modules/codegen/name";
import {
  ensureFunctionIdentifier, defineFunction, functionOffset,
  functionParameterCount, functionParameterRegister,
  recordFunctionReference, patchFunctionReferences,
  firstUnresolvedFunctionIdentifier,
} from "../../node_modules/symbols";

test("function identifiers share the compiler identifier row", () => {
  const ctx = createContext();
  const binding = ensureIdentifierIndex(17, ctx);
  const identifier = ensureFunctionIdentifier(17, ctx);

  expect(identifier).toBe(binding);
  expect(ctx.identifiers).toEqual([17]);
  expect(ctx.identifierKinds).toEqual([IDENTIFIER_KIND_UNRESOLVED_FUNCTION]);
  expect(ctx.identifierCodeOffsets).toEqual([-1]);
  expect(functionOffset(identifier, ctx)).toBeUndefined();
});

test("function definition resolves every recorded call operand", () => {
  const ctx = createContext();
  const identifier = ensureFunctionIdentifier(23, ctx);
  const first = call(ctx);
  const second = call(ctx);
  recordFunctionReference(identifier, first, 0, ctx);
  recordFunctionReference(identifier, second, 0, ctx);
  ret(ctx);
  const target = ctx.instructs.length;
  defineFunction(23, target, [], ctx);
  patchFunctionReferences(identifier, target, ctx);

  expect(functionOffset(identifier, ctx)).toBe(target);
  expect(ctx.identifierKinds[identifier]).toBe(IDENTIFIER_KIND_FUNCTION);
  for (const offset of [first, second]) {
    expect(ctx.instructs.getUint8(offset - 1)).toBe(0xe8);
    expect(offset + 4 + getUint32(ctx.instructs, offset)).toBe(target);
  }
  expect(ctx.functionReferenceIdentifiers).toEqual([-1, -1]);
  expect(firstUnresolvedFunctionIdentifier([identifier], ctx)).toBeUndefined();
});

test("unresolved function references remain discoverable", () => {
  const ctx = createContext();
  const identifier = ensureFunctionIdentifier(31, ctx);
  const unresolvedIdentifiers = [identifier];
  recordFunctionReference(identifier, 7, 0, ctx);

  expect(firstUnresolvedFunctionIdentifier(unresolvedIdentifiers, ctx)).toBe(identifier);
});

test("function identifiers reject a duplicate definition", () => {
  const ctx = createContext();
  defineFunction(41, 10, [], ctx);

  expect(() => defineFunction(41, 20, [], ctx)).toThrow("duplicate global function declaration");
});

test("function parameter identity and register are stored in separate columns", () => {
  const ctx = createContext();
  const identifier = defineFunction(53, 72, [61, 62], ctx);

  expect(functionParameterCount(identifier, ctx)).toBe(2);
  expect(ctx.functionParameterNameIds).toEqual([61, 62]);
  expect(ctx.functionParameterRegisters).toEqual([7, 6]);
  expect(functionParameterRegister(identifier, 61, ctx)).toBe(7);
  expect(functionParameterRegister(identifier, 62, ctx)).toBe(6);
});

test("function patching rejects a deferred call with the wrong argument count", () => {
  const ctx = createContext();
  const identifier = ensureFunctionIdentifier(71, ctx);
  recordFunctionReference(identifier, 8, 0, ctx);

  defineFunction(71, 24, [72], ctx);
  expect(() => patchFunctionReferences(identifier, 24, ctx))
    .toThrow("function argument count mismatch");
});
