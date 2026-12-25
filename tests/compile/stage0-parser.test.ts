import { expect, test } from "bun:test";
import * as ts from "typescript";
import { typeScriptAstTable } from "../../stage0/compat/typescript";
import { SyntaxKind } from "../../node_modules/syntax";

test("Stage0 traverses parsed type annotations and preserves UTF-8 offsets", () => {
  const text = 'const label = "é"; function f(item: Map<string, /* comment */ Array<number>>) {}';
  const file = ts.createSourceFile("entry.ts", text, ts.ScriptTarget.Latest, true);
  const table = typeScriptAstTable(file);
  const annotation = table.kinds.indexOf(SyntaxKind.TypeReference);
  expect(annotation).toBeGreaterThan(0);
  const kinds: number[] = [];
  const starts: number[] = [];
  for (let node = table.firstChildren[annotation]; node !== -1; node = table.nextSiblings[node]) {
    kinds.push(table.kinds[node]);
    starts.push(table.starts[node]);
  }
  expect(kinds).toEqual([
    SyntaxKind.Identifier, SyntaxKind.LessThanToken, SyntaxKind.StringKeyword,
    SyntaxKind.CommaToken, SyntaxKind.Identifier, SyntaxKind.LessThanToken,
    SyntaxKind.NumberKeyword, SyntaxKind.GreaterThanToken, SyntaxKind.GreaterThanToken,
  ]);
  const encoder = new TextEncoder();
  expect(starts[0]).toBe(encoder.encode(text.slice(0, text.indexOf("Map"))).length);
  expect(starts[8]).toBe(encoder.encode(text.slice(0, text.lastIndexOf(">"))).length);
});
