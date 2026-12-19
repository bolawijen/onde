import { expect, test } from "bun:test";
import createContext from "../../src/node_modules/compiler/context";
import { constantNumber } from "../../src/node_modules/compiler/eval-constants";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { writeIntern } from "../../src/name";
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
  ctx.constantIds.push(constantId);
  ctx.constantValues.push(SyntaxKind.Identifier);

  expect(property).toBeGreaterThanOrEqual(0);
  expect(constantNumber(ast, property, ctx)).toBe(SyntaxKind.Identifier);
});
