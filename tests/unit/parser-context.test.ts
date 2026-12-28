import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { eat, type ParseContext } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";
import { createContext, type CompileContext } from "../../node_modules/codegen/context";

test("ParseContext carries source bytes and a cursor", () => {
  const source = new Bytes(1);
  source.push(0x31);
  const parseCtx: ParseContext = { source, index: 0 };
  expect(eat(parseCtx)).toBe(SyntaxKind.NumericLiteral);
  expect(parseCtx.index).toBe(1);
});

test("createContext returns CompileContext", () => {
  const compileCtx: CompileContext = createContext();
  expect(compileCtx.identifiers).toEqual([]);
});
