import { expect, test } from "bun:test";
import { createSourceFile } from "../../stage0/compiler/parser";
import { ScriptTarget } from "../../stage0/compiler/types";
import { adaptSourceFile } from "../../stage0/parse";
import { eat } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

function tokenKinds(source: string): number[] {
  const file = createSourceFile("fixture.ts", source, ScriptTarget.Latest);
  const context = adaptSourceFile(file);
  const result: number[] = [];
  while (true) {
    const kind = eat(context);
    if (kind === SyntaxKind.EndOfFileToken) return result;
    result.push(kind);
  }
}

test("Stage0 walk preserves import, export alias, and nested expression tokens", () => {
  const kinds = tokenKinds(`import { value as local } from "./dep"; export { local as result }; const n = (local + 2) * 3;`);
  expect(kinds.filter(kind => kind === SyntaxKind.ImportKeyword)).toHaveLength(1);
  expect(kinds.filter(kind => kind === SyntaxKind.ExportKeyword)).toHaveLength(1);
  expect(kinds.filter(kind => kind === SyntaxKind.OpenParenToken)).toHaveLength(1);
  expect(kinds.filter(kind => kind === SyntaxKind.CloseParenToken)).toHaveLength(1);
});

test("Stage0 walk keeps type annotations available to eat", () => {
  const kinds = tokenKinds("function identity(value: number): number { return value; }");
  expect(kinds.filter(kind => kind === SyntaxKind.ColonToken)).toHaveLength(2);
  expect(kinds.filter(kind => kind === SyntaxKind.Identifier)).toHaveLength(5);
});
