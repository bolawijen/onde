import { expect, test } from "bun:test";
import { operatorText } from "../../src/parser/ast";
import { parse } from "../../src/parser/parse";
import { SyntaxKind } from "../../src/parser/syntax";
import { toBytes } from "../harness";

test("derives binary, unary, conditional, and optional-chain operators", () => {
  for (const [source, kind, expected] of [
    ["left ?? right;", SyntaxKind.BinaryExpression, "??"],
    ["left instanceof Right;", SyntaxKind.BinaryExpression, "instanceof"],
    ["!ready;", SyntaxKind.PrefixUnaryExpression, "!"],
    ["value!;", SyntaxKind.NonNullExpression, "!"],
    ["count++;", SyntaxKind.PostfixUnaryExpression, "++"],
    ["condition ? yes : no;", SyntaxKind.ConditionalExpression, "?"],
    ["value?.field;", SyntaxKind.PropertyAccessExpression, "?."],
  ] as const) {
    const ast = parse(toBytes(source));
    const node = ast.kinds.indexOf(kind);
    expect(node).toBeGreaterThan(0);
    expect(operatorText(ast, node)).toBe(expected);
  }
});

test("derives operators around comments and whitespace", () => {
  const ast = parse(toBytes("left /* before */ + /* after */ right;"));
  const node = ast.kinds.indexOf(SyntaxKind.BinaryExpression);

  expect(operatorText(ast, node)).toBe("+");
});

test("returns no operator for leaf nodes", () => {
  const ast = parse(toBytes("value;"));
  const node = ast.kinds.indexOf(SyntaxKind.Identifier);

  expect(operatorText(ast, node)).toBe("");
});
