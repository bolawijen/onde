import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { readTemplateLiteral } from "../../node_modules/compiler/instruction";
import { eat } from "../../node_modules/parser/lexer";
import { createParseContext } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("template interpolation restores the outer parser token after successful expressions", () => {
  const literal = "`a${1}b${2}`";
  const scan = createParseContext(toBytes(literal + ";"));
  const kinds = new Bytes(new Uint8Array([SyntaxKind.TemplateHead, SyntaxKind.SemicolonToken]));
  scan.tokenKinds = kinds;
  scan.tokenStarts = [0, literal.length];
  scan.tokenEnds = [literal.length, literal.length + 1];
  expect(eat(scan)).toBe(SyntaxKind.TemplateHead);
  expect(readTemplateLiteral(scan, createContext(), 0)).toBe("a1b2");
  expect(scan.tokenKinds).toBe(kinds);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([literal.length, 0, 1]);
  expect(eat(scan)).toBe(SyntaxKind.SemicolonToken);
});

test("template interpolation restores the outer parser token after a failed expression", () => {
  const literal = "`a${1.5}b`";
  const scan = createParseContext(toBytes(literal + ";"));
  const kinds = new Bytes(new Uint8Array([SyntaxKind.TemplateHead, SyntaxKind.SemicolonToken]));
  scan.tokenKinds = kinds;
  scan.tokenStarts = [0, literal.length];
  scan.tokenEnds = [literal.length, literal.length + 1];
  expect(eat(scan)).toBe(SyntaxKind.TemplateHead);
  expect(() => readTemplateLiteral(scan, createContext(), 0))
    .toThrow("template interpolation requires a string or integer value");
  expect(scan.tokenKinds).toBe(kinds);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([literal.length, 0, 1]);
  expect(eat(scan)).toBe(SyntaxKind.SemicolonToken);
});
