import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { readTemplateLiteral } from "../../node_modules/compiler/template";
import { eat } from "../../node_modules/parser/lexer";
import { createParseContext } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("template spans reuse the parser and restore its outer token on success or failure", () => {
  const literal = '`a${x}b${y}`';
  const scan = createParseContext(toBytes(literal + ";"));
  const kinds = new Bytes(new Uint8Array([SyntaxKind.TemplateHead, SyntaxKind.SemicolonToken]));
  scan.tokenKinds = kinds;
  scan.tokenStarts = [0, literal.length];
  scan.tokenEnds = [literal.length, literal.length + 1];
  expect(eat(scan)).toBe(SyntaxKind.TemplateHead);
  expect(() => readTemplateLiteral(scan, createContext(), 0, () => 1))
    .toThrow("expected '}' after template expression");
  expect(scan.tokenKinds).toBe(kinds);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([literal.length, 0, 1]);
  let n = 0;
  expect(readTemplateLiteral(scan, createContext(), 0, inner => {
    expect(inner).toBe(scan);
    expect(eat(inner)).toBe(SyntaxKind.Identifier);
    return ++n;
  })).toBe("a1b2");
  expect(scan.tokenKinds).toBe(kinds);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([literal.length, 0, 1]);
  expect(eat(scan)).toBe(SyntaxKind.SemicolonToken);
});
