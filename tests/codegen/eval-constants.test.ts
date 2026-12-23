import { expect, test } from "bun:test";
import createContext from "../../node_modules/codegen/context";
import { constantNumber } from "../../node_modules/codegen/eval-constants";
import { SyntaxKind } from "../../node_modules/syntax";
import { AST_FLAG_CONST } from "../../node_modules/ast";
import { readGlobalNameOffset, readNumericConstant, resetNumericConstants, writeGlobalNameOffset, writeIntern, writeNumericConstant } from "../../node_modules/codegen/name";
import { functionIdentifierId, registerFunctionIdentifier } from "../../node_modules/codegen/functions";
import { parse } from "../harness";

function evaluate(source: string): number[] {
  const ast = parse(source);
  const values: number[] = [];
  for (let expression = 0; expression < ast.nodeCount; expression++) {
    if (ast.kinds[expression] !== SyntaxKind.BinaryExpression) continue;
    const value = constantNumber(ast, expression, createContext());
    if (value !== undefined) values.push(value);
  }
  return values;
}

test("constant evaluator folds arithmetic expressions", () => {
  expect(evaluate("const value = 1 + 2 * 3;")).toContain(7);
  expect(evaluate("const value = (10 - 4) / 2;")).toContain(3);
  expect(evaluate("const value = 1_000 + 2;")).toContain(1002);
});

test("constant evaluator rejects unsupported expression kinds", () => {
  const ast = parse("const value = call();");
  const expression = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(expression).toBeGreaterThanOrEqual(0);
  expect(constantNumber(ast, expression, createContext())).toBeUndefined();
});

test("constant evaluator resolves numeric namespace property accesses", () => {
  const ast = parse("const value = SyntaxKind.Identifier;");
  const property = ast.kinds.findIndex((kind) => kind === SyntaxKind.PropertyAccessExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("SyntaxKind", ctx);
  const memberId = writeIntern("Identifier", ctx);
  const constantId = writeIntern("SyntaxKind.Identifier", ctx);

  ctx.namespaceConstantIds.push(namespaceId);
  ctx.namespaceConstantStarts.push(0);
  ctx.namespaceConstantCounts.push(1);
  ctx.namespaceConstantMemberIds.push(memberId);
  ctx.namespaceConstantValueIds.push(constantId);
  writeNumericConstant(constantId, SyntaxKind.Identifier, ctx);

  expect(property).toBeGreaterThanOrEqual(0);
  expect(constantNumber(ast, property, ctx)).toBe(SyntaxKind.Identifier);
});


test("numeric constants share identifier rows with globals and functions", () => {
  const ctx = createContext();
  const global = writeIntern("global", ctx);
  const offset = writeGlobalNameOffset(global, ctx);
  const ids = [global];
  for (let index = 1; index < 70; index++) {
    const id = writeIntern(`name${index}`, ctx);
    ids.push(id);
    registerFunctionIdentifier(id, ctx);
  }
  for (const index of [1, 31, 32, 63, 64, 69]) {
    writeNumericConstant(ids[index], index, ctx);
    expect(readNumericConstant(ids[index], ctx)).toBe(index);
  }
  writeNumericConstant(ids[1], 0, ctx);
  expect(readNumericConstant(ids[1], ctx)).toBe(0);
  expect(readNumericConstant(global, ctx)).toBeUndefined();
  expect(readNumericConstant(ids[30], ctx)).toBeUndefined();
  expect(readNumericConstant(ids[33], ctx)).toBeUndefined();
  writeNumericConstant(ids[32], NaN, ctx);
  expect(readNumericConstant(ids[32], ctx)).toBeNaN();
  registerFunctionIdentifier(ids[32], ctx);
  expect(functionIdentifierId(ctx.funcIdentifierIndexes.length - 1, ctx)).toBe(ids[32]);
  expect(ctx.identifiers).toEqual(ids);
  expect(ctx.identifierValues.length).toBe(ids.length);
  expect(readGlobalNameOffset(global, ctx)).toBe(offset);
  expect(ctx.identifierModifiers.length).toBe(ids.length);
  expect(ctx.identifierModifiers[0] & AST_FLAG_CONST).toBe(0);
  expect(ctx.identifierModifiers[32] & AST_FLAG_CONST).toBe(AST_FLAG_CONST);
  expect(readNumericConstant(-1, ctx)).toBeUndefined();
});


test("distinct bindings with the same spelling share the table without overwriting payloads", () => {
  const ctx = createContext();
  const first = writeIntern("first", ctx);
  const second = writeIntern("second", ctx);
  const firstOffset = writeGlobalNameOffset(first, ctx);
  writeNumericConstant(first, -1, ctx);
  writeNumericConstant(second, 0, ctx);
  const secondOffset = writeGlobalNameOffset(second, ctx);
  expect(readGlobalNameOffset(first, ctx)).toBe(firstOffset);
  expect(readGlobalNameOffset(second, ctx)).toBe(secondOffset);
  expect(readNumericConstant(first, ctx)).toBe(-1);
  expect(readNumericConstant(second, ctx)).toBe(0);
  expect(ctx.identifiers).toEqual([first, first, second, second]);
  expect(ctx.identifierValues.length).toBe(4);
});


test("reset clears constants but preserves global storage rows", () => {
  const ctx = createContext();
  const id = writeIntern("shared", ctx);
  writeNumericConstant(id, 42, ctx);
  const offset = writeGlobalNameOffset(id, ctx);
  resetNumericConstants(ctx);
  expect(readNumericConstant(id, ctx)).toBeUndefined();
  expect(readGlobalNameOffset(id, ctx)).toBe(offset);
  writeNumericConstant(id, 7, ctx);
  expect(readNumericConstant(id, ctx)).toBe(7);
  expect(readGlobalNameOffset(id, ctx)).toBe(offset);
});
