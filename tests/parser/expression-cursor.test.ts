import { expect, test } from "bun:test";
import { needsAssignmentTemporary, parenthesizedCallTarget } from "../../node_modules/parser/expression";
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

test("assignment lookahead distinguishes nested reads from a closing outer parenthesis", () => {
  for (const [rhs, expected] of [
    ["((x)) + 1;", false], ["((x)) + x;", true], ["f((1), x);", true],
    ["f((1), y)); x", false], ["1) + x", false], ["{ value: 1 }", true],
  ] as const) {
    const scan = createParseContext(toBytes("x = " + rhs));
    eat(scan);
    eat(scan);
    expect(needsAssignmentTemporary(scan, 0, 1), rhs).toBe(expected);
    expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([3, 2, undefined]);
  }
});
