import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { lex, tokenLength } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/parser/syntax";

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
