import { expect, test } from "bun:test";
import { parenthesizedCallTarget } from "../../node_modules/parser/expression";
import { eat } from "../../node_modules/parser/lexer";
import { createParseContext } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("parenthesized call lookahead consumes nested wrappers and leaves the argument list", () => {
  for (const text of ["(fn)()", "(((fn! as T[])))()", "(fn satisfies T)()"]) {
    const scan = createParseContext(toBytes(text));
    eat(scan);
    expect(parenthesizedCallTarget(scan)).toBe("fn");
    expect(eat(scan)).toBe(SyntaxKind.OpenParenToken);
  }
});

test("failed parenthesized call lookahead restores the expression cursor", () => {
  for (const text of ["(fn + 1)", "(fn)", "((fn)()", "(fn as T[)()"]) {
    const scan = createParseContext(toBytes(text));
    eat(scan);
    expect(parenthesizedCallTarget(scan)).toBeUndefined();
    expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([1, 0, undefined]);
  }
  const broken = createParseContext(toBytes("(fn as 0x)()"));
  eat(broken);
  expect(() => parenthesizedCallTarget(broken)).toThrow(SyntaxError);
  expect([broken.index, broken.tokenStart, broken.tokenIndex]).toEqual([1, 0, undefined]);
});
