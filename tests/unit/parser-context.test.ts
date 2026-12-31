import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { eat, type ParseContext } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";
import { createContext, type CompileContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";

function sourceBytes(source: string): Bytes {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return bytes;
}

test("ParseContext carries lexer and scanner state", () => {
  const parseCtx: ParseContext = {
    source: sourceBytes("  1"),
    index: 0,
    tokenStart: 0,
    token: SyntaxKind.EndOfFileToken,
    braceDepth: 0,
    parenDepth: 0,
    bracketDepth: 0,
    scanIndex: 0,
    specifierStart: 0,
    moduleSpecifier: "",
    moduleSpecifiers: [],
  };
  expect(eat(parseCtx)).toBe(SyntaxKind.NumericLiteral);
  expect(parseCtx.tokenStart).toBe(2);
  expect(parseCtx.index).toBe(3);
});

test("createContext returns CompileContext", () => {
  const compileCtx: CompileContext = createContext();
  expect(compileCtx.currentParseContext).toBeUndefined();
  expect("identifiers" in compileCtx).toBe(false);
  expect(createParseContext(new Bytes()).valueIdentifiers).toEqual([]);
});
