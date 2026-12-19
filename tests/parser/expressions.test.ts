import { nodeLength } from "../../node_modules/ast";
import { test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { parentIndices } from "../harness";

test("links nested property access nodes", () => {
  const ast = parse(toBytes("process.env.NODE_ENV;"));
  expect(Array.from(ast.kinds.slice(-5))).toEqual([
    SyntaxKind.Identifier, SyntaxKind.Identifier, SyntaxKind.PropertyAccessExpression,
    SyntaxKind.Identifier, SyntaxKind.PropertyAccessExpression,
  ]);
  expect(parentIndices(ast).slice(-5)).toEqual([4, 4, 6, 6, 1]);
  expect(ast.starts[4]).toBe(0);
  expect(nodeLength(ast, 4)).toBe(11);
  expect(ast.starts[6]).toBe(0);
  expect(nodeLength(ast, 6)).toBe(20);
});

test("links nested property access nodes", () => {
  const ast = parse(toBytes("process.env?.NODE_ENV;"));
  expect(Array.from(ast.kinds.slice(-5))).toEqual([
    SyntaxKind.Identifier, SyntaxKind.Identifier, SyntaxKind.PropertyAccessExpression,
    SyntaxKind.Identifier, SyntaxKind.PropertyAccessExpression,
  ]);
  expect(parentIndices(ast).slice(-5)).toEqual([4, 4, 6, 6, 1]);
  expect(ast.starts[4]).toBe(0);
  expect(nodeLength(ast, 4)).toBe(11);
  expect(ast.starts[6]).toBe(0);
  expect(nodeLength(ast, 6)).toBe(21);
});


test("stores an indexed access with its index child", () => {
  const ast = parse(toBytes("array[4];"));
  const access = ast.kinds.indexOf(SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThan(0);
  expect(ast.kinds[ast.firstChildren[access]]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[access]]]).toBe(SyntaxKind.NumericLiteral);
  expect(ast.starts[access]).toBe(0);
  expect(nodeLength(ast, access)).toBe(8);
});


test("parses ??", () => {
  const ast = parse(toBytes("left ?? right;"));
  const expression = ast.kinds.indexOf(SyntaxKind.BinaryExpression);
  expect(expression).toBeGreaterThan(0);
  expect(ast.operatorKinds[expression]).toBe(SyntaxKind.QuestionQuestionToken);
});

test("parses `${str}`", () => {
  const ast = parse(toBytes("`${str}`;"));
  const template = ast.kinds.indexOf(SyntaxKind.TemplateExpression);
  const head = ast.firstChildren[template];
  const span = ast.nextSiblings[head];
  const expression = ast.firstChildren[span];
  const tail = ast.nextSiblings[expression];
  expect(template).toBeGreaterThan(0);
  expect(ast.kinds[head]).toBe(SyntaxKind.TemplateHead);
  expect(ast.kinds[span]).toBe(SyntaxKind.TemplateSpan);
  expect(ast.kinds[expression]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[tail]).toBe(SyntaxKind.TemplateTail);
  expect(ast.starts[expression]).toBe(3);
  expect(nodeLength(ast, expression)).toBe(3);
});


test("parses str!", () => {
  const ast = parse(toBytes("str!"));
  const expression = ast.kinds.indexOf(SyntaxKind.NonNullExpression);
  expect(expression).toBeGreaterThan(0);
  expect(ast.kinds[ast.firstChildren[expression]]).toBe(SyntaxKind.Identifier);
  expect(ast.operatorKinds[expression]).toBe(SyntaxKind.ExclamationToken);
});


test("accepts trailing commas in calls and constructor calls", () => {
  expect(() => parse(toBytes("write(1, 2,);"))).not.toThrow();
});


test("native parser erases selfhost type assertions without losing their runtime operand", () => {
  const ast = parse(toBytes("const table = node as AstTable;"));
  expect(ast.kinds.includes(SyntaxKind.AsExpression)).toBe(false);
  expect(ast.kinds.includes(SyntaxKind.Identifier)).toBe(true);
});

test("conditional expression colons do not begin arrow return-type lookahead", () => {
  const ast = parse(toBytes(
    "const result = flag ? (left(), right()) : fallback; " +
    "const next = (value: number) => value;",
  ));
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.ArrowFunction).length).toBe(1);
});

test("parses typed arrow parameters with default initializers", () => {
  const source = parse(toBytes(
    "const parse = (minimum: number, allowIn = true): number => minimum;",
  ));
  const arrow = source.kinds.indexOf(SyntaxKind.ArrowFunction);
  expect(arrow).toBeGreaterThan(0);
  expect(source.kinds[source.firstChildren[arrow]]).toBe(SyntaxKind.Parameter);
});

test("parses delete as a dedicated unary expression", () => {
  const ast = parse(toBytes("delete object.member;"));
  const statement = ast.firstChildren[0];
  const expression = ast.firstChildren[statement];
  expect(ast.kinds[expression]).toBe(SyntaxKind.DeleteExpression);
  expect(ast.kinds[ast.firstChildren[expression]]).toBe(SyntaxKind.PropertyAccessExpression);
});


test("parses multiple template interpolations through the native parser helpers", () => {
  const sourceText = "const result = `left ${value} mid ${other}`;";
  const ast = parse(toBytes(sourceText));
  const template = ast.kinds.indexOf(SyntaxKind.TemplateExpression);
  expect(template).toBeGreaterThan(0);

  const head = ast.firstChildren[template];
  const firstSpan = ast.nextSiblings[head];
  const firstExpression = ast.firstChildren[firstSpan];
  const middle = ast.nextSiblings[firstExpression];
  const secondSpan = ast.nextSiblings[firstSpan];
  const secondExpression = ast.firstChildren[secondSpan];
  const tail = ast.nextSiblings[secondExpression];

  expect(ast.kinds[head]).toBe(SyntaxKind.TemplateHead);
  expect(ast.kinds[firstSpan]).toBe(SyntaxKind.TemplateSpan);
  expect(ast.kinds[firstExpression]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[middle]).toBe(SyntaxKind.TemplateMiddle);
  expect(ast.kinds[secondSpan]).toBe(SyntaxKind.TemplateSpan);
  expect(ast.kinds[secondExpression]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[tail]).toBe(SyntaxKind.TemplateTail);
  expect(ast.starts[firstExpression]).toBe(sourceText.indexOf("value"));
  expect(ast.starts[secondExpression]).toBe(sourceText.indexOf("other"));
});


test("new constructor suffixes are parsed outside NewExpression", () => {
  const ast = parse(toBytes("const encoded = new TextEncoder().encode(\"hello\");"));
  const newExpression = ast.kinds.findIndex((kind) => kind === SyntaxKind.NewExpression);
  expect(newExpression).toBeGreaterThanOrEqual(0);
  const parent = parentIndices(ast)[newExpression];
  expect(ast.kinds[parent]).toBe(SyntaxKind.PropertyAccessExpression);
});
