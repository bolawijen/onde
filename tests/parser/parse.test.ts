import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { Bytes } from "../../node_modules/bytes";
import { parse, parseSource } from "../../node_modules/parser/parse";
import { eat } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

function bytes(text: string): Bytes {
  const source = new Bytes(text.length);
  for (let index = 0; index < text.length; index++) source.push(text.charCodeAt(index));
  return source;
}

test("parse consumes source with the caller's compile context", () => {
  const context = createContext();
  expect(parse(bytes("const value = 1;"), context)).toBe(context);
});

test("parse accepts empty and comment-only input", () => {
  expect(parse(bytes(""), createContext())).toBeDefined();
  expect(parse(bytes(" // comment\n /* block */"), createContext())).toBeDefined();
});

test("parse reports lexical errors without building an AST", () => {
  for (const source of ["@", "/* unterminated", "'unterminated", "1e"]) {
    expect(() => parse(bytes(source), createContext())).toThrow(SyntaxError);
  }
});

test("parseSource returns source-positioned token columns", () => {
  const source = bytes("const value = 12; // trailing comment");
  const parsed = parseSource(source);
  expect(Array.from(parsed.tokenKinds)).toEqual([
    SyntaxKind.ConstKeyword,
    SyntaxKind.Identifier,
    SyntaxKind.EqualsToken,
    SyntaxKind.NumericLiteral,
    SyntaxKind.SemicolonToken,
    SyntaxKind.EndOfFileToken,
  ]);
  expect(parsed.tokenKinds.length).toBe(parsed.tokenStarts.length);
  expect(parsed.tokenKinds.length).toBe(parsed.tokenEnds.length);
  for (let index = 0; index < parsed.tokenKinds.length; index++) {
    expect(parsed.tokenStarts[index]).toBeLessThanOrEqual(parsed.tokenEnds[index]);
    if (index > 0)
      expect(parsed.tokenStarts[index]).toBeGreaterThanOrEqual(parsed.tokenEnds[index - 1]);
  }
});

test("pre-tokenized input supports cursor rewind during lowering", () => {
  const source = bytes("first(); second();");
  const parsed = parseSource(source);
  const parseCtx = {
    source,
    index: 0,
    tokenStart: 0,
    tokenKinds: parsed.tokenKinds,
    tokenStarts: parsed.tokenStarts,
    tokenEnds: parsed.tokenEnds,
  };
  const firstPass: number[] = [];
  while (true) {
    const kind = eat(parseCtx);
    firstPass.push(kind);
    if (kind === SyntaxKind.EndOfFileToken) break;
  }
  parseCtx.index = 0;
  const secondPass: number[] = [];
  while (true) {
    const kind = eat(parseCtx);
    secondPass.push(kind);
    if (kind === SyntaxKind.EndOfFileToken) break;
  }
  expect(secondPass).toEqual(firstPass);
});
