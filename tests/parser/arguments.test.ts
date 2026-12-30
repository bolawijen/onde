import { expect, test } from "bun:test";
import { countArguments } from "../../node_modules/parser/arguments";
import { createParseContext } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("argument lookahead counts only outer commas and restores the cursor", () => {
  for (const close of [SyntaxKind.CloseParenToken, SyntaxKind.CloseBracketToken]) {
    const end = close === SyntaxKind.CloseParenToken ? ")" : "]";
    const scan = createParseContext(toBytes("f(1,2), [3,4], {x: 5, y: 6}," + end));
    expect(countArguments(scan, close)).toBe(3);
    expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([0, 0, undefined]);
    expect(countArguments(createParseContext(toBytes(end)), close)).toBe(0);
  }
});

test("invalid argument lookahead leaves the parser at the start", () => {
  for (const input of ["a,,b)", "fn(1, 2)"]) {
    const scan = createParseContext(toBytes(input));
    expect(() => countArguments(scan, SyntaxKind.CloseParenToken)).toThrow(SyntaxError);
    expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([0, 0, undefined]);
  }
});
