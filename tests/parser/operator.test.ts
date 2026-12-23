import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("stores lexer token kinds for binary, unary, conditional, and access operators", () => {
  for (const [source, kind, expected] of [
    ["left ?? right;", SyntaxKind.BinaryExpression, SyntaxKind.QuestionQuestionToken],
    ["left instanceof Right;", SyntaxKind.BinaryExpression, SyntaxKind.InstanceOfKeyword],
    ["!ready;", SyntaxKind.PrefixUnaryExpression, SyntaxKind.ExclamationToken],
    ["value!;", SyntaxKind.NonNullExpression, SyntaxKind.ExclamationToken],
    ["condition ? yes : no;", SyntaxKind.ConditionalExpression, SyntaxKind.QuestionToken],
    ["value?.field;", SyntaxKind.PropertyAccessExpression, SyntaxKind.QuestionDotToken],
    ["value.field;", SyntaxKind.PropertyAccessExpression, SyntaxKind.DotToken],
    ["new Item();", SyntaxKind.NewExpression, SyntaxKind.NewKeyword],
  ] as const) {
    const ast = parse(toBytes(source));
    const node = ast.kinds.indexOf(kind);
    expect(node).toBeGreaterThan(0);
    expect(ast.operatorKinds[node]).toBe(expected);
  }
});

test("operator token kinds do not depend on whitespace or comments", () => {
  const ast = parse(toBytes("left /* before */ + /* after */ right;"));
  const node = ast.kinds.indexOf(SyntaxKind.BinaryExpression);
  expect(ast.operatorKinds[node]).toBe(SyntaxKind.PlusToken);
});

test("leaf nodes have no operator token", () => {
  const ast = parse(toBytes("value;"));
  const node = ast.kinds.indexOf(SyntaxKind.Identifier);
  expect(ast.operatorKinds[node]).toBe(0);
});

test("postfix updates encode their operation in kinds, not operator metadata", () => {
  for (const [source, kind] of [
    ["count++;", SyntaxKind.PostfixIncrement],
    ["count--;", SyntaxKind.PostfixDecrement],
  ] as const) {
    const ast = parse(toBytes(source));
    const node = ast.kinds.indexOf(kind);
    expect(node).toBeGreaterThan(0);
    expect(ast.kinds[ast.firstChildren[node]]).toBe(SyntaxKind.Identifier);
    expect(ast.nextSiblings[ast.firstChildren[node]]).toBe(-1);
    expect(ast.operatorKinds[node]).toBe(0);
    expect(ast.kinds.includes(SyntaxKind.PostfixUnaryExpression)).toBe(false);
  }
});
