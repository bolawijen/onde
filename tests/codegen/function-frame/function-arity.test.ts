import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { collectFunctions, functionBlobs } from "../../../node_modules/codegen/functions";
import { sourceUserCall } from "../../../node_modules/codegen/calls";
import { SyntaxKind } from "../../../node_modules/syntax";
import { readIntern, readNameArg, writeGlobalNameRegister, writeIntern, writeNameId } from "../../../node_modules/codegen/name";
import { parse } from "../../harness";

test("function parameters use all six System V argument registers", () => {
  const ast = parse("function sum(a, b, c, d, e, f) { return a + b + c + d + e + f; }");
  const ctx = createContext();
  collectFunctions(ast, ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcParamCounts).toEqual([6]);

  ctx.localNames = [];
  const registers = ["a", "b", "c", "d", "e", "f"].map((name) =>
    writeNameId(readIntern(name, ctx), ctx),
  );
  expect(registers).toEqual([12, 13, 14, 15, 3, 5]);
});

test("function arity above six uses stack-passed parameters", () => {
  const ast = parse("function sum(a, b, c, d, e, f, g) { return g; }");
  const ctx = createContext();
  collectFunctions(ast, ctx);

  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.identifiers[ctx.funcIdentifierIndexes[0]]).toBe(readIntern("sum", ctx));
  expect(ctx.funcParamCounts).toEqual([7]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source function calls reject missing arguments before emitting a call", () => {
  const ast = parse("function pair(left, right) { return left; } pair(1);");
  const ctx = createContext();
  collectFunctions(ast, ctx);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);

  expect(sourceUserCall(0, ast, call, ctx, () => true)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
  expect(ctx.callOperands).toEqual([]);
  expect(Array.from(ctx.warnings)).toEqual([
    `source function call at byte ${ast.starts[call]} expects 2 arguments but got 1`,
  ]);
});

test("source function calls reject extra arguments before evaluating them", () => {
  const ast = parse("function pair(left, right) { return left; } pair(1, 2, 3);");
  const ctx = createContext();
  collectFunctions(ast, ctx);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  let evaluated = 0;

  expect(sourceUserCall(0, ast, call, ctx, () => { evaluated++; return true; })).toBe(false);
  expect(evaluated).toBe(0);
  expect(ctx.instructs.length).toBe(0);
  expect(ctx.callOperands).toEqual([]);
  expect(Array.from(ctx.warnings)).toEqual([
    `source function call at byte ${ast.starts[call]} expects 2 arguments but got 3`,
  ]);
});

test("defaulted source parameter uses its initializer when the caller omits it", () => {
  const ast = parse("function withDefault(value = 7) { return value; } withDefault();");
  const ctx = createContext();
  collectFunctions(ast, ctx);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);

  expect(sourceUserCall(0, ast, call, ctx, () => true)).toBe(true);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);

  functionBlobs(0, ast, ctx);

  expect(ctx.funcOffsets[0]).toBeGreaterThan(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const code = Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length));
  const defaultSeven = [0x41, 0xba, 7, 0, 0, 0];
  expect(code.some((_, index) =>
    defaultSeven.every((byte, offset) => code[index + offset] === byte),
  )).toBe(true);
});

test("defaulted source parameter keeps the caller's supplied argument", () => {
  const ast = parse("function withDefault(value = 7) { return value; } withDefault(3);");
  const ctx = createContext();
  collectFunctions(ast, ctx);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);

  expect(sourceUserCall(0, ast, call, ctx, () => true)).toBe(true);
  functionBlobs(0, ast, ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcOffsets[0]).toBeGreaterThan(0);
});

test("defaulted source boolean parameter uses false when omitted", () => {
  const ast = parse("function withDefault(enabled = false) { if (enabled) return 1; return 0; } withDefault();");
  const ctx = createContext();
  collectFunctions(ast, ctx);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);

  expect(sourceUserCall(0, ast, call, ctx, () => true)).toBe(true);
  functionBlobs(0, ast, ctx);

  const parameterId = ctx.funcParamNames[ctx.funcParamStarts[0]];
  expect(ctx.booleanVars[parameterId]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcOffsets[0]).toBeGreaterThan(0);
});


test("function names share the identifier table without shifting global register bindings", () => {
  const ctx = createContext();
  collectFunctions(parse("function sum(value) { return value; }"), ctx);

  const functionIdentifierIndex = ctx.funcIdentifierIndexes[0];
  expect(ctx.identifiers[functionIdentifierIndex]).toBe(readIntern("sum", ctx));

  const globalId = writeIntern("globalValue", ctx);
  const register = writeGlobalNameRegister(globalId, ctx);
  expect(readNameArg("globalValue", ctx)).toBe(register);
  expect(ctx.identifiers[functionIdentifierIndex]).toBe(readIntern("sum", ctx));
});

test("recollecting functions preserves global identifiers in the shared table", () => {
  const ctx = createContext();
  const globalId = writeIntern("globalValue", ctx);
  const globalRegister = writeGlobalNameRegister(globalId, ctx);

  collectFunctions(parse("function first() { return 1; }"), ctx);
  const firstId = readIntern("first", ctx);

  collectFunctions(parse("function second() { return 2; }"), ctx);
  const secondId = readIntern("second", ctx);

  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.identifiers[ctx.funcIdentifierIndexes[0]]).toBe(secondId);
  expect(ctx.identifiers).toEqual([globalId, secondId]);
  expect(ctx.identifiers).not.toContain(firstId);
  expect(readNameArg("globalValue", ctx)).toBe(globalRegister);
});
