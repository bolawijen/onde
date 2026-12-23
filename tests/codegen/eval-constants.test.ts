import { expect, test } from "bun:test";
import createContext from "../../node_modules/codegen/context";
import { constantNumber } from "../../node_modules/codegen/eval-constants";
import { SyntaxKind } from "../../node_modules/syntax";
import { readNumericConstant, writeGlobalNameOffset, writeIntern, writeNumericConstant } from "../../node_modules/codegen/name";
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
  for (const index of [0, 31, 32, 63, 64, 69]) {
    writeNumericConstant(ids[index], index, ctx);
    expect(readNumericConstant(ids[index], ctx)).toBe(index);
  }
  expect(readNumericConstant(ids[30], ctx)).toBeUndefined();
  expect(readNumericConstant(ids[33], ctx)).toBeUndefined();
  writeNumericConstant(ids[32], NaN, ctx);
  expect(readNumericConstant(ids[32], ctx)).toBeNaN();
  registerFunctionIdentifier(ids[32], ctx);
  expect(functionIdentifierId(ctx.funcIdentifierIndexes.length - 1, ctx)).toBe(ids[32]);
  expect(ctx.identifiers).toEqual(ids);
  expect(ctx.identifierOffsets.length).toBe(ids.length);
  expect(ctx.identifierOffsets[0]).toBe(offset);
  expect(ctx.constantValues.length).toBe(ids.length);
  expect(ctx.constantBits.length).toBe(Math.ceil(ids.length / 32));
  expect(readNumericConstant(-1, ctx)).toBeUndefined();
});
