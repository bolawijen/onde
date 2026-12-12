import { test, expect } from "bun:test";
import * as ts from "../../lib/typescript.js";
import { SyntaxKind, syntaxKindName } from "../../src/parser/syntax";

test("internal syntax IDs match the parser's TypeScript version", () => {
  for (const [name, value] of Object.entries(SyntaxKind)) {
    if (!isNaN(Number(name))) continue;
    expect(ts.SyntaxKind[name as keyof typeof ts.SyntaxKind]).toBe(value);
    expect(syntaxKindName(value as number)).toBe(String(ts.SyntaxKind[value as any]));
  }
});
