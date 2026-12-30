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

test("parseSource validates without retaining token columns", () => {
  expect(parseSource(bytes("const value = 12; // trailing comment"))).toBeUndefined();
});

test("parseSource marks function declarations as requiring global storage", () => {
  const features = { requiresGlobalStorage: false };
  parseSource(bytes("function read() {}"), features);
  expect(features.requiresGlobalStorage).toBe(true);
});

test("parseSource marks arrow functions as requiring global storage", () => {
  const features = { requiresGlobalStorage: false };
  parseSource(bytes("const read = () => 1;"), features);
  expect(features.requiresGlobalStorage).toBe(true);
});

test("parseSource marks classes as requiring global storage", () => {
  const features = { requiresGlobalStorage: false };
  parseSource(bytes("class Reader {}"), features);
  expect(features.requiresGlobalStorage).toBe(true);
});

test("parseSource marks exports as requiring global storage", () => {
  const features = { requiresGlobalStorage: false };
  parseSource(bytes("export const value = 1;"), features);
  expect(features.requiresGlobalStorage).toBe(true);
});

test("parseSource keeps scalar-only sources register eligible", () => {
  const features = { requiresGlobalStorage: false };
  parseSource(bytes("let value = 1; value++;"), features);
  expect(features.requiresGlobalStorage).toBe(false);
});

test("source lexer supports cursor rewind", () => {
  const source = bytes("first(); second();");
  const parseCtx = {
    source, index: 0, tokenStart: 0, token: SyntaxKind.EndOfFileToken,
    braceDepth: 0, parenDepth: 0, bracketDepth: 0, scanIndex: 0,
    specifierStart: 0, moduleSpecifier: "", moduleSpecifiers: [],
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
