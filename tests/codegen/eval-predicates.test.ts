import { expect, test } from "bun:test";
import * as ts from "typescript";
import createContext from "../../src/node_modules/compiler/context";
import { writeIntern } from "../../src/name";
import { isIntegerExpression } from "../../src/node_modules/compiler/eval-integers";
import {
  isBooleanConditionSupported,
  isBooleanOperandSupported,
  isStringValue,
  knownTruthiness,
  literalNullishness,
} from "../../src/node_modules/compiler/eval-predicates";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { parse } from "../harness";

function expression(source: string, kind: SyntaxKind) {
  const ast = parse(source);
  const index = ast.kinds.findIndex((nodeKind) => nodeKind === kind);
  expect(index).toBeGreaterThanOrEqual(0);
  return { ast, index };
}

function literal(expressionText: string): ts.Expression {
  const source = ts.createSourceFile("test.ts", `const value = ${expressionText};`, ts.ScriptTarget.Latest, true);
  return (source.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer!;
}

test("nullish literal analysis identifies null and undefined", () => {
  expect(literalNullishness(literal("null"))).toBe(true);
  expect(literalNullishness(literal("undefined"))).toBe(true);
  expect(literalNullishness(literal("(null)"))).toBe(true);
  expect(literalNullishness(literal("42"))).toBe(false);
  expect(literalNullishness(literal("value"))).toBeUndefined();
});

test("boolean operand analysis accepts literals and rejects calls", () => {
  const value = expression("const value = 42;", SyntaxKind.NumericLiteral);
  expect(isBooleanOperandSupported(value.ast, value.index, createContext())).toBe(true);
  const call = expression("const value = call();", SyntaxKind.CallExpression);
  expect(isBooleanOperandSupported(call.ast, call.index, createContext())).toBe(false);
});


test("boolean operand analysis accepts proven integer property reads", () => {
  const value = expression("const value = input.length;", SyntaxKind.PropertyAccessExpression);
  expect(isIntegerExpression(value.ast, value.index, createContext())).toBe(true);
  expect(isBooleanOperandSupported(value.ast, value.index, createContext())).toBe(true);
});

test("packed boolean operands resolve built-in constants from AST spans", () => {
  const undefinedValue = expression("const value = undefined === 0;", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(undefinedValue.ast, undefinedValue.index, createContext())).toBe(true);

  const nanValue = expression("const value = NaN > 0;", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(nanValue.ast, nanValue.index, createContext())).toBe(true);

  const infinityKey = expression("const value = Infinity in {};", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(infinityKey.ast, infinityKey.index, createContext())).toBe(true);
});

test("boolean condition analysis accepts null comparison operands", () => {
  const comparison = expression("const value = null === 0;", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(comparison.ast, comparison.index, createContext())).toBe(true);
});

test("boolean condition analysis accepts comparisons and short-circuit logic", () => {
  const comparison = expression("const value = 1 < 2;", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(comparison.ast, comparison.index, createContext())).toBe(true);
  const logical = expression("const value = (1 < 2) && (2 !== 0);", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(logical.ast, logical.index, createContext())).toBe(true);
});

test("known truthiness handles NaN, infinities, and zero", () => {
  const nan = expression("NaN;", SyntaxKind.Identifier);
  const infinity = expression("Infinity;", SyntaxKind.Identifier);
  const zero = expression("const value = 0;", SyntaxKind.NumericLiteral);

  expect(knownTruthiness(nan.ast, nan.index, createContext())).toBe(false);
  expect(knownTruthiness(infinity.ast, infinity.index, createContext())).toBe(true);
  expect(knownTruthiness(zero.ast, zero.index, createContext())).toBe(false);
});

test("string value analysis recognizes literals", () => {
  const value = expression('const value = "hello";', SyntaxKind.StringLiteral);
  expect(isStringValue(value.ast, value.index, createContext())).toBe(true);
  const number = expression("const value = 42;", SyntaxKind.NumericLiteral);
  expect(isStringValue(number.ast, number.index, createContext())).toBe(false);
});

test("boolean condition analysis accepts decimal integer property keys", () => {
  const numericKey = expression("const value = 10 in { 10: 1 };", SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(numericKey.ast, numericKey.index, createContext())).toBe(true);
});

test("boolean condition analysis recognizes statically resolvable in expressions", () => {
  const literalObject = expression('const value = "name" in { name: 1 };', SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(literalObject.ast, literalObject.index, createContext())).toBe(true);

  const unknownKey = expression('const value = key in { name: 1 };', SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(unknownKey.ast, unknownKey.index, createContext())).toBe(false);
});

test("in condition support rejects dynamic object property keys", () => {
  const dynamicKey = expression('const value = getKey() in { name: 1 };', SyntaxKind.BinaryExpression);
  expect(isBooleanConditionSupported(dynamicKey.ast, dynamicKey.index, createContext())).toBe(false);
});

test("boolean conditions accept numeric namespace property operands", () => {
  const ast = parse("const value = 0 === SyntaxKind.Identifier;");
  const comparison = ast.kinds.findIndex((kind) => kind === SyntaxKind.BinaryExpression);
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

  expect(isIntegerExpression(ast, property, ctx)).toBe(true);
  expect(isBooleanConditionSupported(ast, comparison, ctx)).toBe(true);
});
