import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget, SyntaxKind as TsSyntaxKind } from "typescript";
import { createContext, callExpression } from "../../src/codegen";
import { compile } from "../harness";
import { evalUserCall } from "../../src/codegen/call-user-arguments";
import { resolveArgList } from "../../src/codegen/call-argument-list";
import { ARG_NUMBER, readArgKind, readArgNumber } from "../../src/codegen/args";
import { argRegister } from "../../src/codegen/functions";
import { movImm } from "../../src/codegen/control-flow";
import { movImm } from "../../src/codegen/control-flow";

function callFrom(source: string) {
  const file = createSourceFile("typescript-call-spread.ts", source, ScriptTarget.Latest, true);
  const statement = file.statements[0] as import("typescript").ExpressionStatement;
  expect(statement.expression.kind).toBe(TsSyntaxKind.CallExpression);
  return statement.expression as import("typescript").CallExpression;
}

test("TypeScript user calls expand nested static array spreads before ABI placement", () => {
  const call = callFrom("target(1, ...[2, ...[3]], 4);");
  const ctx = createContext();
  ctx.funcParamCounts.push(4);

  expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);

  const expected = createContext();
  [1, 2, 3, 4].forEach((value, index) => movImm(argRegister(index), value, expected));
  expected.instructs.push(0xe8, 0, 0, 0, 0);
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)])
    .toEqual([...expected.instructs.buffer.subarray(0, expected.instructs.length)]);
});

test("TypeScript user calls reject runtime spreads before lowering arguments", () => {
  const call = callFrom("target(1, ...values);");
  const ctx = createContext();
  ctx.funcParamCounts.push(2);

  expect(evalUserCall(call, 0, ctx, () => {
    throw new Error("runtime spread arguments must not be lowered");
  })).toBeUndefined();
  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.instructs.length).toBe(0);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
});

test("TypeScript plugin argument lists expand nested static literal spreads", () => {
  const call = callFrom("target(1, ...[2, ...[3]], 4);");
  const ctx = createContext();
  const args = resolveArgList(call, ctx, () => false);

  expect(args).toBeGreaterThanOrEqual(0);
  expect(ctx.callArgCounts[args!]).toBe(4);
  expect([0, 1, 2, 3].map(index => {
    expect(readArgKind(args!, index, ctx)).toBe(ARG_NUMBER);
    return readArgNumber(args!, index, ctx);
  })).toEqual([1, 2, 3, 4]);
});

test("TypeScript plugin argument lists reject runtime spreads before emitting an argument list", () => {
  const call = callFrom("target(...values);");
  const ctx = createContext();

  expect(resolveArgList(call, ctx, () => false)).toBeUndefined();
  expect(ctx.callArgCounts).toEqual([]);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
});
test("TypeScript calls reject sparse literal spreads without an undefined ABI tag", () => {
  const call = callFrom("target(...[1, , 3]);");
  const ctx = createContext();

  expect(resolveArgList(call, ctx, () => false)).toBeUndefined();
  expect(ctx.callArgCounts).toEqual([]);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
});

test("TypeScript array.push expands nested static literal spread arguments", () => {
  const ctx = compile("let values = [1];");
  const call = callFrom("values.push(2, ...[3, ...[4]]);");
  const result = callExpression(call, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.NumericLiteral) return false;
    movImm(dest, Number((expression as import("typescript").NumericLiteral).text), context);
    return true;
  });

  expect(result).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript array.push rejects runtime spread identifiers", () => {
  const ctx = compile("let values = [1]; let more = [2, 3];");
  const call = callFrom("values.push(...more);");
  const result = callExpression(call, ctx, () => false);

  expect(result).toBeUndefined();
  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
