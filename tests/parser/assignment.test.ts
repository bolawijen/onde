
import { test, expect } from "bun:test";
import { lexIntoColumns } from "../../node_modules/parser/lexer";
import { toBytes } from "../harness";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind, isBinaryKind } from "../../node_modules/syntax";
import { parentIndices } from "../harness";

test("stores token kinds and source spans in caller-owned columns", () => {
  const source = toBytes("let x=7;");
  const capacity = source.length + 1;
  const kinds = new Uint8Array(capacity);
  const starts = new Uint32Array(capacity);
  const lengths = new Uint32Array(capacity);
  const tokenCount = lexIntoColumns(source, kinds, starts, lengths);
  expect(Array.from(kinds.slice(0, tokenCount))).toEqual([
    SyntaxKind.LetKeyword, SyntaxKind.Identifier, SyntaxKind.EqualsToken,
    SyntaxKind.NumericLiteral, SyntaxKind.SemicolonToken, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from(starts.slice(0, tokenCount))).toEqual([0, 4, 5, 6, 7, 8]);
  expect(Array.from(lengths.slice(0, tokenCount))).toEqual([3, 1, 1, 1, 1, 0]);
});


test("stores dense token lengths for keywords, identifiers, and literals", () => {
  const source = toBytes("const y = 8;");
  const capacity = source.length + 1;
  const kinds = new Uint8Array(capacity);
  const starts = new Uint32Array(capacity);
  const lengths = new Uint32Array(capacity);
  const tokenCount = lexIntoColumns(source, kinds, starts, lengths);
  expect(Array.from(kinds.slice(0, tokenCount))).toEqual([
    SyntaxKind.ConstKeyword, SyntaxKind.Identifier, SyntaxKind.EqualsToken,
    SyntaxKind.NumericLiteral, SyntaxKind.SemicolonToken, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from(starts.slice(0, tokenCount))).toEqual([0, 6, 8, 10, 11, 12]);
  expect(Array.from(lengths.slice(0, tokenCount))).toEqual([5, 1, 1, 1, 1, 0]);
});

test("stores a property assignment expression", () => {
  const ast = parse(toBytes("context.modules = Modules;"));
  const assignment = ast.kinds.indexOf(SyntaxKind.EqualsToken);
  expect(assignment).toBeGreaterThan(0);
  expect(parentIndices(ast)[assignment]).toBe(1);
  expect(ast.kinds[ast.firstChildren[assignment]]).toBe(SyntaxKind.PropertyAccessExpression);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[assignment]]]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[assignment]).toBe(SyntaxKind.EqualsToken);
});



test("stores an indexed assignment expression", () => {
  const ast = parse(toBytes("modules[2] = Module;"));
  const assignment = ast.kinds.indexOf(SyntaxKind.EqualsToken);
  expect(assignment).toBeGreaterThan(0);
  expect(parentIndices(ast)[assignment]).toBe(1);
  expect(ast.kinds[ast.firstChildren[assignment]]).toBe(SyntaxKind.ElementAccessExpression);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[assignment]]]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[assignment]).toBe(SyntaxKind.EqualsToken);
});

test("parses bitwise and logical compound assignments", () => {
  const ast = parse(toBytes("flags |= mask; ready &&= enabled; value ??= fallback;"));
  const operators = Array.from(ast.kinds).filter(isBinaryKind);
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
  expect(ast.kinds[root]).toBe(SyntaxKind.BarEqualsToken);
  expect(ast.kinds[right]).toBe(SyntaxKind.AmpersandEqualsToken);
});

test("rejects a compound assignment without a value", () => {
  expect(() => parse(toBytes("flags |= ;"))).toThrow(SyntaxError);
});

