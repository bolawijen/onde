import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { eat, skipWhitespaceAndComments } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

function expectTokens(text: string, expected: readonly (readonly [number, string])[]): void {
  const ast = { source: new Bytes(new TextEncoder().encode(text)), index: 0 };
  for (const [kind, spelling] of expected) {
    skipWhitespaceAndComments(ast);
    const start = ast.index;
    expect(eat(ast)).toBe(kind);
    expect(new TextDecoder().decode(ast.source.buffer.subarray(start, ast.index))).toBe(spelling);
  }
  expect(eat(ast)).toBe(SyntaxKind.EndOfFileToken);
  expect(ast.index).toBe(ast.source.length);
  expect(Object.keys(ast)).toEqual(["source", "index", "tokenStart"]);
}

test("eat returns a kind and advances through source without token storage", () => {
  expectTokens(' /* comment */ console . log ( "hello" ) ', [
    [SyntaxKind.Identifier, "console"], [SyntaxKind.DotToken, "."],
    [SyntaxKind.Identifier, "log"], [SyntaxKind.OpenParenToken, "("],
    [SyntaxKind.StringLiteral, '"hello"'], [SyntaxKind.CloseParenToken, ")"],
  ]);
});

test("eat reads longest-match operators", () => {
  expectTokens("=== !== >>>= &&= ||= ??= **= ...", [
    [SyntaxKind.EqualsEqualsEqualsToken, "==="],
    [SyntaxKind.ExclamationEqualsEqualsToken, "!=="],
    [SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken, ">>>="],
    [SyntaxKind.AmpersandAmpersandEqualsToken, "&&="],
    [SyntaxKind.BarBarEqualsToken, "||="],
    [SyntaxKind.QuestionQuestionEqualsToken, "??="],
    [SyntaxKind.AsteriskAsteriskEqualsToken, "**="],
    [SyntaxKind.DotDotDotToken, "..."],
  ]);
});

test("eat recognizes numeric and bigint spellings", () => {
  expectTokens("0xff 0b10_01 0o7_1 1_000 .5 2.5e+3 9n 0x10n", [
    [SyntaxKind.NumericLiteral, "0xff"], [SyntaxKind.NumericLiteral, "0b10_01"],
    [SyntaxKind.NumericLiteral, "0o7_1"], [SyntaxKind.NumericLiteral, "1_000"],
    [SyntaxKind.NumericLiteral, ".5"], [SyntaxKind.NumericLiteral, "2.5e+3"],
    [SyntaxKind.BigIntLiteral, "9n"], [SyntaxKind.BigIntLiteral, "0x10n"],
  ]);
});

test("eat distinguishes identifiers, keywords and dots", () => {
  expectTokens("const $value _next alpha . .. ...", [
    [SyntaxKind.ConstKeyword, "const"], [SyntaxKind.Identifier, "$value"],
    [SyntaxKind.Identifier, "_next"], [SyntaxKind.Identifier, "alpha"],
    [SyntaxKind.DotToken, "."], [SyntaxKind.DotToken, "."],
    [SyntaxKind.DotToken, "."], [SyntaxKind.DotDotDotToken, "..."],
  ]);
});

test("eat recognizes template spellings", () => {
  expectTokens("`plain` `head ${value} tail`", [
    [SyntaxKind.NoSubstitutionTemplateLiteral, "`plain`"],
    [SyntaxKind.TemplateHead, "`head ${value} tail`"],
  ]);
});

test("eat leaves regex interpretation to the parser", () => {
  expectTokens("8 / 2; /a+/g", [
    [SyntaxKind.NumericLiteral, "8"], [SyntaxKind.SlashToken, "/"],
    [SyntaxKind.NumericLiteral, "2"], [SyntaxKind.SemicolonToken, ";"],
    [SyntaxKind.SlashToken, "/"], [SyntaxKind.Identifier, "a"],
    [SyntaxKind.PlusToken, "+"], [SyntaxKind.SlashToken, "/"],
    [SyntaxKind.Identifier, "g"],
  ]);
});

test("eat rejects invalid source", () => {
  const cases = [
    ["/*", /unterminated comment at byte 0/],
    ['"unterminated', /unterminated string at byte 0/],
    ['"', /unterminated string at byte 0/],
    ["1e", /numeric exponent requires digits at byte 0/],
    ["0x", /numeric base prefix requires digits at byte 0/],
    ["1__0", /numeric separator must be between digits at byte 1/],
    ["@", /unexpected byte 0x40 at 0/],
  ] as const;
  for (const [text, message] of cases) {
    const ast = { source: new Bytes(new TextEncoder().encode(text)), index: 0 };
    expect(() => eat(ast)).toThrow(message);
  }
});

test("eat stops at the logical byte length, not backing capacity", () => {
  const source = new Bytes(new TextEncoder().encode("alpha>>="), 6);
  const ast = { source, index: 0 };
  expect(eat(ast)).toBe(SyntaxKind.Identifier);
  expect(ast.index).toBe(5);
  expect(eat(ast)).toBe(SyntaxKind.GreaterThanToken);
  expect(eat(ast)).toBe(SyntaxKind.EndOfFileToken);
  expect(ast.index).toBe(6);
});

test("skipWhitespaceAndComments advances only the source index", () => {
  const source = new Bytes(new TextEncoder().encode(" \t/* x */ // y\n  hello"));
  const ast = { source, index: 0 };
  skipWhitespaceAndComments(ast);
  expect(ast.index).toBe(source.length - 5);
  expect(eat(ast)).toBe(SyntaxKind.Identifier);
  expect(ast.index).toBe(source.length);
  expect(Object.keys(ast)).toEqual(["source", "index", "tokenStart"]);
});

test("eat reaches EOF on empty and comment-only input", () => {
  expectTokens("", []);
  expectTokens(" // comment", []);
});
