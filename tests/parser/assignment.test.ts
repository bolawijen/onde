
import { test, expect } from "bun:test";
import { lex } from "../../node_modules/parser/lexer";
import { toBytes } from "../harness";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { parentIndices } from "../harness";

test("stores token kinds and source spans", () => {
  const { tokens, tokenLengths } = lex(toBytes("let x=7;"));
  expect(Array.from({ length: tokens.tokenCount }, (_, index) => tokens.kinds[index])).toEqual([
    SyntaxKind.LetKeyword, SyntaxKind.Identifier, SyntaxKind.EqualsToken,
    SyntaxKind.NumericLiteral, SyntaxKind.SemicolonToken, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from({ length: tokens.tokenCount }, (_, index) => tokens.starts[index])).toEqual([0, 4, 5, 6, 7, 8]);
  expect(Array.from({ length: tokens.tokenLengthCount }, (_, index) => tokenLengths[index])).toEqual([1, 1, 3, 1]);
});


test("stores token kinds and source spans", () => {
  const { tokens, tokenLengths } = lex(toBytes("const y = 8;"));
  expect(Array.from(tokens.kinds).slice(0, tokens.tokenCount)).toEqual([
    SyntaxKind.ConstKeyword, SyntaxKind.Identifier, SyntaxKind.EqualsToken,
    SyntaxKind.NumericLiteral, SyntaxKind.SemicolonToken, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from(tokens.starts).slice(0, tokens.tokenCount)).toEqual([0, 6, 8, 10, 11, 12]);
  expect(Array.from(tokenLengths).slice(0, tokens.tokenLengthCount)).toEqual([1, 1, 3, 1]);
});

test("stores a property assignment expression", () => {
  const ast = parse(toBytes("context.modules = Modules;"));
  const assignment = ast.kinds.indexOf(SyntaxKind.BinaryExpression);
  expect(assignment).toBeGreaterThan(0);
  expect(parentIndices(ast)[assignment]).toBe(1);
  expect(ast.kinds[ast.firstChildren[assignment]]).toBe(SyntaxKind.PropertyAccessExpression);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[assignment]]]).toBe(SyntaxKind.Identifier);
  expect(ast.operatorKinds[assignment]).toBe(SyntaxKind.EqualsToken);
});



test("stores an indexed assignment expression", () => {
  const ast = parse(toBytes("modules[2] = Module;"));
  const assignment = ast.kinds.indexOf(SyntaxKind.BinaryExpression);
  expect(assignment).toBeGreaterThan(0);
  expect(parentIndices(ast)[assignment]).toBe(1);
  expect(ast.kinds[ast.firstChildren[assignment]]).toBe(SyntaxKind.ElementAccessExpression);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[assignment]]]).toBe(SyntaxKind.Identifier);
  expect(ast.operatorKinds[assignment]).toBe(SyntaxKind.EqualsToken);
});

test("parses bitwise and logical compound assignments", () => {
  const ast = parse(toBytes("flags |= mask; ready &&= enabled; value ??= fallback;"));
  const operators = Array.from(ast.kinds, (kind, node) => kind === SyntaxKind.BinaryExpression
    ? ast.operatorKinds[node] : undefined).filter((operator) => operator !== undefined);
  expect(operators).toEqual([
    SyntaxKind.BarEqualsToken,
    SyntaxKind.AmpersandAmpersandEqualsToken,
    SyntaxKind.QuestionQuestionEqualsToken,
  ]);
});

test("parses chained assignment from right to left", () => {
  const ast = parse(toBytes("a |= b &= c;"));
  const root = ast.firstChildren[ast.firstChildren[0]];
  const right = ast.nextSiblings[ast.firstChildren[root]];
  expect(ast.operatorKinds[root]).toBe(SyntaxKind.BarEqualsToken);
  expect(ast.kinds[right]).toBe(SyntaxKind.BinaryExpression);
  expect(ast.operatorKinds[right]).toBe(SyntaxKind.AmpersandEqualsToken);
});

test("rejects a compound assignment without a value", () => {
  expect(() => parse(toBytes("flags |= ;"))).toThrow(SyntaxError);
});

