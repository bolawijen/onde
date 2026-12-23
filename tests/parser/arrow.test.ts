import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { typeAnnotationText } from "../../node_modules/ast";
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

test("parses anonymous and named function expressions with frame metadata", () => {
  const ast = parse(toBytes(
    "const calculate = function(value: number, fallback = 2): number { return value + fallback; }; " +
    "const named = function named(value: string) { return value; };",
  ));
  const expressions = Array.from(ast.kinds)
    .map((kind, index) => kind === SyntaxKind.FunctionExpression ? index : -1)
    .filter(index => index !== -1);
  expect(expressions).toHaveLength(2);
  const anonymous = expressions[0];
  const firstParameter = ast.firstChildren[anonymous];
  expect(ast.kinds[firstParameter]).toBe(SyntaxKind.Parameter);
  expect(ast.kinds[ast.firstChildren[firstParameter]]).toBe(SyntaxKind.Identifier);
  expect(typeAnnotationText(ast, firstParameter)).toBe("number");
  const secondParameter = ast.nextSiblings[firstParameter];
  expect(ast.kinds[secondParameter]).toBe(SyntaxKind.Parameter);
  const defaultValue = ast.nextSiblings[ast.firstChildren[secondParameter]];
  expect(defaultValue).toBeGreaterThan(0);
  expect(ast.kinds[defaultValue]).toBe(SyntaxKind.NumericLiteral);
  const named = expressions[1];
  expect(ast.kinds[ast.firstChildren[named]]).toBe(SyntaxKind.Identifier);
});

test("parses immediately invoked function expressions", () => {
  const ast = parse(toBytes("(function(value: number) { return value; })(1);"));
  expect(ast.kinds).toContain(SyntaxKind.FunctionExpression);
  expect(ast.kinds).toContain(SyntaxKind.CallExpression);
});

test("arrow parameters retain type and default initializer metadata", () => {
  const ast = parse(toBytes("const calculate = (value: number = 7) => value;"));
  const arrow = Array.from(ast.kinds).findIndex(kind => kind === SyntaxKind.ArrowFunction);
  expect(arrow).toBeGreaterThanOrEqual(0);
  const parameter = ast.firstChildren[arrow];
  expect(ast.kinds[parameter]).toBe(SyntaxKind.Parameter);
  expect(typeAnnotationText(ast, parameter)).toBe("number");
  const annotation = ast.nextSiblings[ast.firstChildren[parameter]];
  expect(ast.kinds[annotation]).toBe(SyntaxKind.TypeReference);
  const initializer = ast.nextSiblings[annotation];
  expect(initializer).toBeGreaterThanOrEqual(0);
  expect(ast.kinds[initializer]).toBe(SyntaxKind.NumericLiteral);
});

