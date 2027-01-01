import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { eat, type ParseContext } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";
import { createContext, type CompileContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { readIntern, readInternText, writeIntern } from "../../node_modules/codegen/name";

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
    internPool: new Bytes(),
    internStarts: [],
    internLengths: [],
  };
  expect(eat(parseCtx)).toBe(SyntaxKind.NumericLiteral);
  expect(parseCtx.tokenStart).toBe(2);
  expect(parseCtx.index).toBe(3);
});

test("ParseContext byte columns use growable Bytes storage", () => {
  const parseCtx = createParseContext(new Bytes());
  parseCtx.fieldKinds!.push(1);
  parseCtx.fieldModifiers!.push(SyntaxKind.ConstKeyword);
  expect(parseCtx.fieldKinds!.getUint8(0)).toBe(1);
  expect(parseCtx.fieldModifiers!.getUint8(0)).toBe(SyntaxKind.ConstKeyword);
  expect(Array.isArray(parseCtx.fieldNames)).toBe(true);
  expect(Array.isArray(parseCtx.fieldValues)).toBe(true);
});

test("createContext returns CompileContext", () => {
  const compileCtx: CompileContext = createContext();
  expect(compileCtx.currentParseContext).toBeUndefined();
  expect("fieldNames" in compileCtx).toBe(false);
  expect(createParseContext(new Bytes()).fieldNames).toEqual([]);
});

test("intern IDs are local to each ParseContext", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  expect(writeIntern("alpha", compileCtx)).toBe(0);
  compileCtx.currentParseContext = second;
  expect(writeIntern("beta", compileCtx)).toBe(0);
  expect(readIntern("alpha", compileCtx)).toBe(-1);
  expect(readInternText(0, compileCtx)).toBe("beta");

  compileCtx.currentParseContext = first;
  expect(readInternText(0, compileCtx)).toBe("alpha");
  expect(readIntern("alpha", compileCtx)).toBe(0);
});
