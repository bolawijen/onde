import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { Bytes } from "../../node_modules/bytes";
import { parse } from "../../node_modules/parser/parse";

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
