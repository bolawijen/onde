import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { toBytes } from "../harness";

test("parses parenthesized and single-parameter arrow functions", () => {
  for (const source of ["run((value) => value + 1);", "run(value => value);"]) {
    const ast = parse(toBytes(source));
    const arrow = ast.kinds.findIndex((kind) => kind === SyntaxKind.ArrowFunction);
    expect(arrow).toBeGreaterThanOrEqual(0);
    expect(ast.kinds[ast.firstChildren[arrow]]).toBe(SyntaxKind.Parameter);
  }
});

test("parses empty-parameter and block-bodied arrow functions", () => {
  for (const source of ["run(() => 1);", "run((value) => { return value; });"]) {
    const ast = parse(toBytes(source));
    expect(ast.kinds.some((kind) => kind === SyntaxKind.ArrowFunction)).toBe(true);
  }
});

test("parses arrow functions with return type annotations", () => {
  const source = "run((source: AstTable, index: number): number | undefined => index);";
  const ast = parse(toBytes(source));
  expect(ast.kinds).toContain(SyntaxKind.ArrowFunction);
});


test("parenthesized conditional expressions are not mistaken for typed arrow parameters", () => {
  const source =
    "const selected = operator ? (known ? right : left) : (known ? left : right); " +
    "const callback = (value: number): number => value;";
  const ast = parse(toBytes(source));
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.ConditionalExpression)).toHaveLength(3);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.ArrowFunction)).toHaveLength(1);
});

test("rejects malformed arrow parameters and missing bodies", () => {
  for (const source of ["run((, value) => value);", "run((value) => );", "run((value: number): number value);"]) {
    expect(() => parse(toBytes(source))).toThrow(SyntaxError);
  }
});
