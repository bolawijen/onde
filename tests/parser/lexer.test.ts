import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { lex, tokenLength } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

test("lexer helpers preserve token indexes, starts, and variable token lengths", () => {
  const sourceText = "const pattern = /a+/g; const count = 42;";
  const source = new Bytes(new TextEncoder().encode(sourceText));
  const result = lex(source);
  const tokenCount = result.tokens.kinds.length;

  const regex = Array.from({ length: tokenCount }, (_, index) => index)
    .find((index) => result.tokens.kinds[index] === SyntaxKind.RegularExpressionLiteral);
  const number = Array.from({ length: tokenCount }, (_, index) => index)
    .find((index) => result.tokens.kinds[index] === SyntaxKind.NumericLiteral);

  expect(regex).toBeDefined();
  expect(number).toBeDefined();

  const regexLength = tokenLength(result.tokens, result.tokenLengths, regex!);
  const numberLength = tokenLength(result.tokens, result.tokenLengths, number!);

  expect(result.tokens.starts[regex!]).toBe(sourceText.indexOf("/a+/g"));
  expect(regexLength).toBe("/a+/g".length);
  expect(sourceText.slice(result.tokens.starts[regex!], result.tokens.starts[regex!] + regexLength))
    .toBe("/a+/g");

  expect(result.tokens.starts[number!]).toBe(sourceText.indexOf("42"));
  expect(numberLength).toBe(2);
  expect(sourceText.slice(result.tokens.starts[number!], result.tokens.starts[number!] + numberLength))
    .toBe("42");
});


test("lexer decodes longest-match operators without arithmetic coercion", () => {
  const sourceText = "a === b !== c >>>= d &&= e ||= f ??= g **= h ... i";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const cases = [
    ["===", SyntaxKind.EqualsEqualsEqualsToken],
    ["!==", SyntaxKind.ExclamationEqualsEqualsToken],
    [">>>=", SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken],
    ["&&=", SyntaxKind.AmpersandAmpersandEqualsToken],
    ["||=", SyntaxKind.BarBarEqualsToken],
    ["??=", SyntaxKind.QuestionQuestionEqualsToken],
    ["**=", SyntaxKind.AsteriskAsteriskEqualsToken],
    ["...", SyntaxKind.DotDotDotToken],
  ] as const;
  for (const [operator, expectedKind] of cases) {
    const start = sourceText.indexOf(operator);
    const token = Array.from(result.tokens.starts).indexOf(start);
    expect(token).toBeGreaterThanOrEqual(0);
    expect(result.tokens.kinds[token]).toBe(expectedKind);
  }
});

test("lexer distinguishes no-substitution templates from template heads", () => {
  const sourceText = "const plain = `plain`; const dynamic = `head ${value} tail`;";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const kinds = Array.from(result.tokens.kinds);
  expect(kinds).toContain(SyntaxKind.NoSubstitutionTemplateLiteral);
  expect(kinds).toContain(SyntaxKind.TemplateHead);
});

test("lexer validates numeric separators, radix prefixes, exponents, and bigint lengths", () => {
  const sourceText = "0xff 0b10_01 0o7_1 1_000 .5 2.5e+3 9n";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const numericTokens = Array.from(result.tokens.kinds)
    .map((kind, index) => ({ kind, index }))
    .filter(({ kind }) => kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.BigIntLiteral);
  expect(numericTokens).toHaveLength(7);
  expect(numericTokens.map(({ index }) => tokenLength(result.tokens, result.tokenLengths, index)))
    .toEqual([4, 7, 5, 5, 2, 6, 2]);
  expect(numericTokens[6].kind).toBe(SyntaxKind.BigIntLiteral);
});

test("lexer rejects malformed comments, strings, exponents, radix literals, and separators", () => {
  const invalid = [
    ["/*", /unterminated comment at byte 0/],
    ["\"unterminated", /unterminated string at byte 0/],
    ["1e", /numeric exponent requires digits at byte 0/],
    ["0x", /numeric base prefix requires digits at byte 0/],
    ["1__0", /numeric separator must be between digits at byte 1/],
  ] as const;
  for (const [sourceText, message] of invalid) {
    const source = new Bytes(new TextEncoder().encode(sourceText));
    expect(() => lex(source)).toThrow(message);
  }
});
