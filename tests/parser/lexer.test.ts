import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { eat, lexInto, lexIntoColumns, skipWhitespaceAndComments } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

function lexForTest(source: Bytes, sourceStart = 0, sourceEnd = source.length) {
  const capacity = sourceEnd - sourceStart + 1;
  const kinds = new Uint8Array(capacity);
  const starts = new Uint32Array(capacity);
  const lengths = new Uint32Array(capacity);
  const tokenCount = lexIntoColumns(source, kinds, starts, lengths, sourceStart, sourceEnd);
  return { kinds, starts, lengths, tokenCount };
}


test("lexer helpers preserve token indexes, starts, and variable token lengths", () => {
  const sourceText = "const pattern = /a+/g; const count = 42;";
  const source = new Bytes(new TextEncoder().encode(sourceText));
  const result = lexForTest(source);
  const tokenCount = result.tokenCount;

  const regex = Array.from({ length: tokenCount }, (_, index) => index)
    .find((index) => result.kinds[index] === SyntaxKind.RegularExpressionLiteral);
  const number = Array.from({ length: tokenCount }, (_, index) => index)
    .find((index) => result.kinds[index] === SyntaxKind.NumericLiteral);

  expect(regex).toBeDefined();
  expect(number).toBeDefined();

  const regexLength = result.lengths[regex!];
  const numberLength = result.lengths[number!];

  expect(result.starts[regex!]).toBe(sourceText.indexOf("/a+/g"));
  expect(regexLength).toBe("/a+/g".length);
  expect(sourceText.slice(result.starts[regex!], result.starts[regex!] + regexLength))
    .toBe("/a+/g");

  expect(result.starts[number!]).toBe(sourceText.indexOf("42"));
  expect(numberLength).toBe(2);
  expect(sourceText.slice(result.starts[number!], result.starts[number!] + numberLength))
    .toBe("42");
});


test("lexer decodes longest-match operators without arithmetic coercion", () => {
  const sourceText = "a === b !== c >>>= d &&= e ||= f ??= g **= h ... i";
  const result = lexForTest(new Bytes(new TextEncoder().encode(sourceText)));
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
    const token = Array.from({ length: result.tokenCount }, (_, index) => result.starts[index]).indexOf(start);
    expect(token).toBeGreaterThanOrEqual(0);
    expect(result.kinds[token]).toBe(expectedKind);
    expect(result.lengths[token]).toBe(operator.length);
  }
});

test("lexer distinguishes no-substitution templates from template heads", () => {
  const sourceText = "const plain = `plain`; const dynamic = `head ${value} tail`;";
  const result = lexForTest(new Bytes(new TextEncoder().encode(sourceText)));
  const kinds = Array.from({ length: result.tokenCount }, (_, index) => result.kinds[index]);
  expect(kinds).toContain(SyntaxKind.NoSubstitutionTemplateLiteral);
  expect(kinds).toContain(SyntaxKind.TemplateHead);
});

test("lexer validates numeric separators, radix prefixes, exponents, and bigint lengths", () => {
  const sourceText = "0xff 0b10_01 0o7_1 1_000 .5 2.5e+3 9n";
  const result = lexForTest(new Bytes(new TextEncoder().encode(sourceText)));
  const numericTokens = Array.from(result.kinds)
    .map((kind, index) => ({ kind, index }))
    .filter(({ kind }) => kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.BigIntLiteral);
  expect(numericTokens).toHaveLength(7);
  expect(numericTokens.map(({ index }) => result.lengths[index]))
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
    expect(() => lexForTest(source)).toThrow(message);
  }
});


test("lexer distinguishes regex literals from division using the previous token", () => {
  const sourceText = "return /a+/g; const value = left / right; call(/b+/i);";
  const result = lexForTest(new Bytes(new TextEncoder().encode(sourceText)));
  const regexStarts = Array.from(result.kinds)
    .map((kind, index) => ({ kind, start: result.starts[index] }))
    .filter(({ kind }) => kind === SyntaxKind.RegularExpressionLiteral)
    .map(({ start }) => start);

  expect(regexStarts).toEqual([sourceText.indexOf("/a+/g"), sourceText.indexOf("/b+/i")]);
  const slashStart = sourceText.indexOf("/", sourceText.indexOf("left /"));
  const slashToken = Array.from(result.starts).indexOf(slashStart);
  expect(result.kinds[slashToken]).toBe(SyntaxKind.SlashToken);
});

test("lexer recognizes identifier-start bytes and leading-dot decimals", () => {
  const sourceText = "$value _next alpha .5";
  const result = lexForTest(new Bytes(new TextEncoder().encode(sourceText)));
  const identifierStarts = Array.from(result.kinds)
    .map((kind, index) => ({ kind, start: result.starts[index] }))
    .filter(({ kind }) => kind === SyntaxKind.Identifier)
    .map(({ start }) => start);

  expect(identifierStarts).toEqual([0, 7, 13]);
  const numberStart = sourceText.indexOf(".5");
  const numberToken = Array.from(result.starts).indexOf(numberStart);
  expect(result.kinds[numberToken]).toBe(SyntaxKind.NumericLiteral);
  expect(result.lengths[numberToken]).toBe(2);
});

test("lexer distinguishes single dots, repeated dots, and ellipsis", () => {
  const sourceText = ". .. ...";
  const result = lexForTest(new Bytes(new TextEncoder().encode(sourceText)));
  const punctuation = Array.from(result.kinds)
    .map((kind, index) => ({ kind, start: result.starts[index] }))
    .filter(({ kind }) => kind === SyntaxKind.DotToken || kind === SyntaxKind.DotDotDotToken);

  expect(punctuation).toEqual([
    { kind: SyntaxKind.DotToken, start: 0 },
    { kind: SyntaxKind.DotToken, start: 2 },
    { kind: SyntaxKind.DotToken, start: 3 },
    { kind: SyntaxKind.DotDotDotToken, start: 5 },
  ]);
  expect(punctuation.map(({ kind }, index) =>
    result.lengths[Array.from(result.kinds).findIndex((candidate, tokenIndex) =>
      candidate === kind && result.starts[tokenIndex] === punctuation[index].start)]))
    .toEqual([1, 1, 1, 3]);
});

test("lexer reports the hexadecimal byte and offset for an unknown token", () => {
  const source = new Bytes(new TextEncoder().encode("@"));
  expect(() => lexForTest(source)).toThrow(/unexpected byte 0x40 at 0/);
});

test("lexer tracks logical token and token-length counts for an empty source", () => {
  const result = lexForTest(new Bytes(new Uint8Array(0)));

  expect(result.tokenCount).toBe(1);
  expect(result.kinds[0]).toBe(SyntaxKind.EndOfFileToken);
  expect(result.starts[0]).toBe(0);
  expect(result.lengths[0]).toBe(0);
});

test("lexer reports malformed numeric exponents as SyntaxError instances", () => {
  const source = new Bytes(new TextEncoder().encode("1e"));
  expect(() => lexForTest(source)).toThrow(SyntaxError);
});


test("lexes a source window with absolute offsets and bounded lookahead", () => {
  const source = new Bytes(0);
  source.writeUtf8("prefixalpha>>=suffix");
  const result = lexForTest(source, 6, 12);
  expect(Array.from(result.kinds.slice(0, result.tokenCount))).toEqual([
    SyntaxKind.Identifier, SyntaxKind.GreaterThanToken, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from(result.starts.slice(0, result.tokenCount))).toEqual([6, 11, 12]);
  expect(result.lengths[0]).toBe(5);
  const empty = lexForTest(source, 12, 12);
  expect(empty.tokenCount).toBe(1);
  expect(empty.starts[0]).toBe(12);
  expect(() => lexForTest(source, 12, 11)).toThrow(RangeError);
});

test("source windows stop comments and identifiers at file boundaries", () => {
  const source = new Bytes(0);
  source.writeUtf8("wordnext//commentconst x = 1;");
  const word = lexForTest(source, 0, 4);
  expect(word.lengths[0]).toBe(4);
  const comment = lexForTest(source, 8, 17);
  expect(comment.tokenCount).toBe(1);
  expect(comment.starts[0]).toBe(17);
});

test("lexer writes token triples directly into a caller-owned buffer", () => {
  const sourceText = 'const value = /a+/g; console.log("ready", 42);';
  const source = new Bytes(new TextEncoder().encode(sourceText));
  const retained = lexForTest(source);
  const output = new Uint32Array((source.length + 1) * 3);
  const count = lexInto(source, output);

  expect(count).toBe(retained.tokenCount);
  for (let index = 0; index < count; index++) {
    expect(output[index * 3]).toBe(retained.kinds[index]);
    expect(output[index * 3 + 1]).toBe(retained.starts[index]);
    expect(output[index * 3 + 2]).toBe(retained.lengths[index]);
  }
});


test("eat returns only a kind and source spans need no cursor metadata", () => {
  const text = ' /* comment */ console . log ( "hello" ) ';
  const source = new Bytes(new TextEncoder().encode(text));
  const cursor = { source, index: 0 };
  const expected = [
    [SyntaxKind.Identifier, "console"],
    [SyntaxKind.DotToken, "."],
    [SyntaxKind.Identifier, "log"],
    [SyntaxKind.OpenParenToken, "("],
    [SyntaxKind.StringLiteral, '"hello"'],
    [SyntaxKind.CloseParenToken, ")"],
    [SyntaxKind.EndOfFileToken, ""],
  ] as const;
  for (const [kind, spelling] of expected) {
    skipWhitespaceAndComments(cursor);
    const start = cursor.index;
    expect(eat(cursor)).toBe(kind);
    expect(text.slice(start, cursor.index)).toBe(spelling);
  }
  expect(Object.keys(cursor)).toEqual(["source", "index"]);
});


test("eat reads slash operators without a previous token parameter", () => {
  const source = new Bytes(new TextEncoder().encode("8 / 2; /a+/g"));
  const cursor = { source, index: 0 };
  const expected = [SyntaxKind.NumericLiteral, SyntaxKind.SlashToken,
    SyntaxKind.NumericLiteral, SyntaxKind.SemicolonToken,
    SyntaxKind.SlashToken, SyntaxKind.Identifier, SyntaxKind.PlusToken,
    SyntaxKind.SlashToken, SyntaxKind.Identifier, SyntaxKind.EndOfFileToken];
  for (const token of expected) expect(eat(cursor)).toBe(token);
  expect(Object.keys(cursor)).toEqual(["source", "index"]);
});


test("skipWhitespaceAndComments advances only the source cursor", () => {
  const source = new Bytes(new TextEncoder().encode(" \t/* x */ // y\n  hello"));
  const ast = { source, index: 0 };
  skipWhitespaceAndComments(ast);
  expect(ast.index).toBe(source.length - 5);
  expect(eat(ast)).toBe(SyntaxKind.Identifier);
  expect(ast.index).toBe(source.length);
  expect(Object.keys(ast)).toEqual(["source", "index"]);
});
