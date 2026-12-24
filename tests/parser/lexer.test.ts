import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { lex, lexEach, tokenLength } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

test("lexer helpers preserve token indexes, starts, and variable token lengths", () => {
  const sourceText = "const pattern = /a+/g; const count = 42;";
  const source = new Bytes(new TextEncoder().encode(sourceText));
  const result = lex(source);
  const tokenCount = result.tokens.tokenCount;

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
    const token = Array.from({ length: result.tokens.tokenCount }, (_, index) => result.tokens.starts[index]).indexOf(start);
    expect(token).toBeGreaterThanOrEqual(0);
    expect(result.tokens.kinds[token]).toBe(expectedKind);
    expect(tokenLength(result.tokens, result.tokenLengths, token)).toBe(operator.length);
  }
});

test("lexer distinguishes no-substitution templates from template heads", () => {
  const sourceText = "const plain = `plain`; const dynamic = `head ${value} tail`;";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const kinds = Array.from({ length: result.tokens.tokenCount }, (_, index) => result.tokens.kinds[index]);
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


test("lexer distinguishes regex literals from division using the previous token", () => {
  const sourceText = "return /a+/g; const value = left / right; call(/b+/i);";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const regexStarts = Array.from(result.tokens.kinds)
    .map((kind, index) => ({ kind, start: result.tokens.starts[index] }))
    .filter(({ kind }) => kind === SyntaxKind.RegularExpressionLiteral)
    .map(({ start }) => start);

  expect(regexStarts).toEqual([sourceText.indexOf("/a+/g"), sourceText.indexOf("/b+/i")]);
  const slashStart = sourceText.indexOf("/", sourceText.indexOf("left /"));
  const slashToken = Array.from(result.tokens.starts).indexOf(slashStart);
  expect(result.tokens.kinds[slashToken]).toBe(SyntaxKind.SlashToken);
});

test("lexer recognizes identifier-start bytes and leading-dot decimals", () => {
  const sourceText = "$value _next alpha .5";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const identifierStarts = Array.from(result.tokens.kinds)
    .map((kind, index) => ({ kind, start: result.tokens.starts[index] }))
    .filter(({ kind }) => kind === SyntaxKind.Identifier)
    .map(({ start }) => start);

  expect(identifierStarts).toEqual([0, 7, 13]);
  const numberStart = sourceText.indexOf(".5");
  const numberToken = Array.from(result.tokens.starts).indexOf(numberStart);
  expect(result.tokens.kinds[numberToken]).toBe(SyntaxKind.NumericLiteral);
  expect(tokenLength(result.tokens, result.tokenLengths, numberToken)).toBe(2);
});

test("lexer distinguishes single dots, repeated dots, and ellipsis", () => {
  const sourceText = ". .. ...";
  const result = lex(new Bytes(new TextEncoder().encode(sourceText)));
  const punctuation = Array.from(result.tokens.kinds)
    .map((kind, index) => ({ kind, start: result.tokens.starts[index] }))
    .filter(({ kind }) => kind === SyntaxKind.DotToken || kind === SyntaxKind.DotDotDotToken);

  expect(punctuation).toEqual([
    { kind: SyntaxKind.DotToken, start: 0 },
    { kind: SyntaxKind.DotToken, start: 2 },
    { kind: SyntaxKind.DotToken, start: 3 },
    { kind: SyntaxKind.DotDotDotToken, start: 5 },
  ]);
  expect(punctuation.map(({ kind }, index) => tokenLength(result.tokens, result.tokenLengths,
    Array.from(result.tokens.kinds).findIndex((candidate, tokenIndex) =>
      candidate === kind && result.tokens.starts[tokenIndex] === punctuation[index].start))))
    .toEqual([1, 1, 1, 3]);
});

test("lexer reports the hexadecimal byte and offset for an unknown token", () => {
  const source = new Bytes(new TextEncoder().encode("@"));
  expect(() => lex(source)).toThrow(/unexpected byte 0x40 at 0/);
});

test("lexer tracks logical token and token-length counts for an empty source", () => {
  const result = lex(new Bytes(new Uint8Array(0)));

  expect(result.tokens.tokenCount).toBe(1);
  expect(result.tokens.kinds[0]).toBe(SyntaxKind.EndOfFileToken);
  expect(result.tokens.starts[0]).toBe(0);
  expect(result.tokens.tokenLengthCount).toBe(0);
});

test("lexer reports malformed numeric exponents as SyntaxError instances", () => {
  const source = new Bytes(new TextEncoder().encode("1e"));
  expect(() => lex(source)).toThrow(SyntaxError);
});


test("lexes a source window with absolute offsets and bounded lookahead", () => {
  const source = new Bytes(0);
  source.writeUtf8("prefixalpha>>=suffix");
  const result = lex(source, 6, 12);
  expect(Array.from(result.tokens.kinds.slice(0, result.tokens.tokenCount))).toEqual([
    SyntaxKind.Identifier, SyntaxKind.GreaterThanToken, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from(result.tokens.starts.slice(0, result.tokens.tokenCount))).toEqual([6, 11, 12]);
  expect(tokenLength(result.tokens, result.tokenLengths, 0)).toBe(5);
  const empty = lex(source, 12, 12);
  expect(empty.tokens.tokenCount).toBe(1);
  expect(empty.tokens.starts[0]).toBe(12);
  expect(() => lex(source, 12, 11)).toThrow(RangeError);
});

test("source windows stop comments and identifiers at file boundaries", () => {
  const source = new Bytes(0);
  source.writeUtf8("wordnext//commentconst x = 1;");
  const word = lex(source, 0, 4);
  expect(tokenLength(word.tokens, word.tokenLengths, 0)).toBe(4);
  const comment = lex(source, 8, 17);
  expect(comment.tokens.tokenCount).toBe(1);
  expect(comment.tokens.starts[0]).toBe(17);
});

test("lexer streams each token without retaining full token columns", () => {
  const sourceText = 'const value = /a+/g; console.log("ready", 42);';
  const source = new Bytes(new TextEncoder().encode(sourceText));
  const retained = lex(source);
  const streamed: { kind: number; start: number; length: number }[] = [];
  const count = lexEach(source, (kind, start, length) => {
    streamed.push({ kind, start, length });
  });

  expect(count).toBe(retained.tokens.tokenCount);
  expect(streamed.map((token) => token.kind))
    .toEqual(Array.from(retained.tokens.kinds.slice(0, retained.tokens.tokenCount)));
  expect(streamed.map((token) => token.start))
    .toEqual(Array.from(retained.tokens.starts.slice(0, retained.tokens.tokenCount)));
  expect(streamed.map((token) => token.length))
    .toEqual(Array.from({ length: retained.tokens.tokenCount }, (_, index) =>
      tokenLength(retained.tokens, retained.tokenLengths, index)));
});
