import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { writeIntern } from "../../node_modules/codegen/name";
import { ARG_STRING, writeArg, writeArgList } from "../../node_modules/codegen/args";
import { numericStringValue } from "../../node_modules/codegen/string-code-unit";

test("counted numeric strings match Number across signs, whitespace and invalid digits", () => {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  const args = writeArgList(1, ctx);
  for (const text of ["", " ", "\u00A0-0\u3000", "0X1a", "0b11", "0o31", "12.", ".5",
    "2.5e-3", "1e+308", "1e-309", "+Infinity", "-Infinity", "Infinity", "12\0", "+",
    "-", "1_2", "9 0", "0x", "-0xA", "0b2", "1..2", "1e", ".e1", "e1", ".", "NaN"]) {
    writeArg(args, 0, ARG_STRING, writeIntern(text, ctx), ctx);
    expect(numericStringValue(args, 0, ctx)).toBe(Number(text));
  }
});
