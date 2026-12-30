import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { functionBindingIntervals } from "../../node_modules/compiler/function-liveness";
import { eat } from "../../node_modules/parser/lexer";
import { createParseContext } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { toBytes } from "../harness";

test("function liveness records last uses without consuming the function body", () => {
  const body = "{ let a=1; let b=a; let c=b; let d=c; let e=d; let f=e; return f; }";
  const scan = createParseContext(toBytes(body));
  const ctx = createContext();
  expect(eat(scan)).toBe(SyntaxKind.OpenBraceToken);
  expect(functionBindingIntervals(scan, ctx, [], 6)).toBe(true);
  expect(ctx.functionIntervalEnds).toEqual(["a", "b", "c", "d", "e", "f"].map(
    name => body.lastIndexOf(name + ";"),
  ));
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([1, 0, undefined]);
  expect(eat(scan)).toBe(SyntaxKind.LetKeyword);
});

test("an unsupported access rewinds the pre-tokenized cursor before fallback", () => {
  const scan = createParseContext(toBytes("{ a.b }"));
  scan.tokenKinds = new Bytes(new Uint8Array([
    SyntaxKind.OpenBraceToken, SyntaxKind.Identifier, SyntaxKind.DotToken,
    SyntaxKind.Identifier, SyntaxKind.CloseBraceToken,
  ]));
  scan.tokenStarts = [0, 2, 3, 4, 6];
  scan.tokenEnds = [1, 3, 4, 5, 7];
  expect(eat(scan)).toBe(SyntaxKind.OpenBraceToken);
  expect(functionBindingIntervals(scan, createContext(), [], 6)).toBe(false);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([1, 0, 1]);
  expect(eat(scan)).toBe(SyntaxKind.Identifier);
});

test("a lexer error leaves the original body cursor available for diagnostics", () => {
  const scan = createParseContext(toBytes("{ let a = 0x; }"));
  eat(scan);
  expect(() => functionBindingIntervals(scan, createContext(), [], 6)).toThrow(SyntaxError);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([1, 0, undefined]);
});
