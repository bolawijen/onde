import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("stores operators directly as AST kinds", () => {
  for (const [source, kind] of [
    ["left ?? right;", SyntaxKind.QuestionQuestionToken],
    ["left instanceof Right;", SyntaxKind.InstanceOfKeyword],
    ["!ready;", SyntaxKind.ExclamationToken],
    ["+value;", SyntaxKind.UnaryPlus],
    ["-value;", SyntaxKind.UnaryMinus],
    ["++value;", SyntaxKind.PlusPlusToken],
    ["--value;", SyntaxKind.MinusMinusToken],
    ["value!;", SyntaxKind.NonNullExpression],
    ["condition ? yes : no;", SyntaxKind.ConditionalExpression],
    ["value?.field;", SyntaxKind.OptionalPropertyAccessExpression],
    ["value?.[index];", SyntaxKind.OptionalElementAccessExpression],
    ["value.field;", SyntaxKind.PropertyAccessExpression],
    ["new Item();", SyntaxKind.NewExpression],
  ] as const) {
    const ast = parse(toBytes(source));
    expect(ast.kinds.indexOf(kind)).toBeGreaterThan(0);
  }
});

test("operator kinds do not depend on whitespace or comments", () => {
  const ast = parse(toBytes("left /* before */ + /* after */ right;"));
  const node = ast.kinds.indexOf(SyntaxKind.PlusToken);
  expect(node).toBeGreaterThan(0);
  const left = ast.firstChildren[node];
  expect(ast.kinds[left]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[ast.nextSiblings[left]]).toBe(SyntaxKind.Identifier);
});

test("postfix updates encode their operation in kinds", () => {
  for (const [source, kind] of [
    ["count++;", SyntaxKind.PostfixIncrement],
    ["count--;", SyntaxKind.PostfixDecrement],
  ] as const) {
    const ast = parse(toBytes(source));
    const node = ast.kinds.indexOf(kind);
    expect(node).toBeGreaterThan(0);
    expect(ast.kinds[ast.firstChildren[node]]).toBe(SyntaxKind.Identifier);
    expect(ast.nextSiblings[ast.firstChildren[node]]).toBe(-1);
  }
});
