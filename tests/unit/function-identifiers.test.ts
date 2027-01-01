import { expect, test } from "bun:test";
import { getUint32, getUint8 } from "../../node_modules/bytes/access";
import { call, ret } from "../../node_modules/codegen/control-flow";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import {
  ensureIdentifierIndex, IDENTIFIER_KIND_FUNCTION, IDENTIFIER_KIND_UNRESOLVED_FUNCTION,
} from "../../node_modules/codegen/name";
import {
  ensureFunctionIdentifier, defineFunction, functionOffset,
  functionParameterCount, functionParameterRegister,
  recordFunctionReference, patchFunctionReferences,
  firstUnresolvedFunctionIdentifier,
} from "../../node_modules/symbols";

function createSymbolContexts() {
  const compileCtx = createContext();
  const parseCtx = createParseContext(new Bytes());
  parseCtx.moduleIndex = 0;
  compileCtx.currentParseContext = parseCtx;
  return { compileCtx, parseCtx };
}


test("function identifiers share the ParseContext identifier row", () => {
  const { compileCtx: ctx, parseCtx } = createSymbolContexts();
  const binding = ensureIdentifierIndex(17, ctx);
  const identifier = ensureFunctionIdentifier(17, ctx);

  expect(identifier).toBe(binding);
  expect(parseCtx.fieldNames).toEqual([17]);
  expect(getUint8(parseCtx.fieldKinds!, 0)).toBe(IDENTIFIER_KIND_UNRESOLVED_FUNCTION);
  expect(parseCtx.identifierCodeOffsets).toEqual([-1]);
  expect(parseCtx.identifierPaths).toEqual([-1]);
  expect(functionOffset(identifier, ctx)).toBeUndefined();
});

test("same identifier row in different ParseContexts keeps separate references", () => {
  const ctx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());
  first.moduleIndex = 0;
  second.moduleIndex = 1;
  first.moduleContexts = [first, second];
  second.moduleContexts = [first, second];

  ctx.currentParseContext = first;
  const firstRow = ensureFunctionIdentifier(19, ctx);
  const operand = call(ctx);
  recordFunctionReference(firstRow, operand, 0, ctx);

  ctx.currentParseContext = second;
  const secondRow = ensureFunctionIdentifier(19, ctx);
  defineFunction(19, 0, [], ctx);
  patchFunctionReferences(secondRow, 0, ctx);
  expect(secondRow).toBe(firstRow);
  expect(ctx.functionReferenceIdentifiers).toEqual([firstRow]);
  expect(ctx.functionReferenceModules).toEqual([0]);

  ctx.currentParseContext = second;
  expect(functionOffset(secondRow, ctx)).toBe(0);
  ctx.currentParseContext = first;
  const target = ctx.instructs.length;
  defineFunction(19, target, [], ctx);
  patchFunctionReferences(firstRow, target, ctx);
  expect(ctx.functionReferenceIdentifiers).toEqual([-1]);
  expect(operand + 4 + getUint32(ctx.instructs, operand)).toBe(target);
});

test("function definition resolves every recorded call operand", () => {
  const { compileCtx: ctx, parseCtx } = createSymbolContexts();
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
  expect(getUint8(parseCtx.fieldKinds!, identifier)).toBe(IDENTIFIER_KIND_FUNCTION);
  for (const offset of [first, second]) {
    expect(ctx.instructs.getUint8(offset - 1)).toBe(0xe8);
    expect(offset + 4 + getUint32(ctx.instructs, offset)).toBe(target);
  }
  expect(ctx.functionReferenceIdentifiers).toEqual([-1, -1]);
  expect(firstUnresolvedFunctionIdentifier([identifier], ctx)).toBeUndefined();
});

test("unresolved function references remain discoverable", () => {
  const { compileCtx: ctx } = createSymbolContexts();
  const identifier = ensureFunctionIdentifier(31, ctx);
  const unresolvedIdentifiers = [identifier];
  recordFunctionReference(identifier, 7, 0, ctx);

  expect(firstUnresolvedFunctionIdentifier(unresolvedIdentifiers, ctx)).toBe(identifier);
});

test("function identifiers reject a duplicate definition", () => {
  const { compileCtx: ctx } = createSymbolContexts();
  defineFunction(41, 10, [], ctx);

  expect(() => defineFunction(41, 20, [], ctx)).toThrow("duplicate global function declaration");
});

test("function parameter identity and register are stored in separate columns", () => {
  const { compileCtx: ctx } = createSymbolContexts();
  const identifier = defineFunction(53, 72, [61, 62], ctx);

  expect(functionParameterCount(identifier, ctx)).toBe(2);
  expect(ctx.functionParameterNameIds).toEqual([61, 62]);
  expect(ctx.functionParameterRegisters).toEqual([7, 6]);
  expect(functionParameterRegister(identifier, 61, ctx)).toBe(7);
  expect(functionParameterRegister(identifier, 62, ctx)).toBe(6);
});

test("function patching rejects a deferred call with the wrong argument count", () => {
  const { compileCtx: ctx } = createSymbolContexts();
  const identifier = ensureFunctionIdentifier(71, ctx);
  recordFunctionReference(identifier, 8, 0, ctx);

  defineFunction(71, 24, [72], ctx);
  expect(() => patchFunctionReferences(identifier, 24, ctx))
    .toThrow("function argument count mismatch");
});
