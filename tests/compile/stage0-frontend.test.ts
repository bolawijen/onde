import { expect, test } from "bun:test";
import { createSourceFile } from "../../stage0/compiler/parser";
import { ScriptTarget } from "../../stage0/compiler/types";
import { adaptSourceFile } from "../../stage0/parse";
import { createParseContext, inspectSourceFeatures } from "../../node_modules/parser/parse";
import { eat } from "../../node_modules/parser/lexer";
import { Bytes } from "../../node_modules/bytes";
import { SyntaxKind } from "../../node_modules/syntax";

function stage0Tokens(source: string) {
  const file = createSourceFile("fixture.ts", source, ScriptTarget.Latest);
  const context = adaptSourceFile(file);
  const tokens: Array<{ kind: number; start: number; end: number }> = [];
  while (true) {
    const kind = eat(context);
    if (kind === SyntaxKind.EndOfFileToken) break;
    tokens.push({ kind, start: context.tokenStart, end: context.index });
  }
  return { context, tokens };
}

test("Stage0 AST walk feeds all tokens to the shared compiler cursor", () => {
  const source = "export function sum(a: number, b: number) { return a + b; }";
  const { context, tokens } = stage0Tokens(source);
  const compilerCursor = createParseContext(new Bytes(new TextEncoder().encode(source)));
  const kinds: number[] = [];
  while (true) {
    const kind = eat(compilerCursor);
    if (kind === SyntaxKind.EndOfFileToken) break;
    kinds.push(kind);
  }
  expect(tokens.map(token => token.kind)).toEqual(kinds);
  expect(context.tokenKinds?.length).toBe(tokens.length);
});

test("Stage0 token spans are UTF-8 byte offsets", () => {
  const source = `const label = "🍡 café"; console.log(label);`;
  const { tokens } = stage0Tokens(source);
  const label = tokens.find(token => new TextDecoder().decode(new TextEncoder().encode(source)).slice(token.start, token.end) === "label");
  expect(label?.start).toBe(new TextEncoder().encode(source.slice(0, source.indexOf("label"))).length);
});

test("Stage0 token columns inspect features without the restricted native lexer", () => {
  const source = "const label = `slot ${name}`;";
  const { context } = stage0Tokens(source);
  const features = { requiresGlobalStorage: false };
  expect(() => inspectSourceFeatures(context, features)).not.toThrow();
  expect(features.requiresGlobalStorage).toBe(false);
});

test("Stage0 collapses interpolated templates into one full-span token", () => {
  const source = 'const message = `invalid ${label} slot: ${value}`;';
  const { tokens } = stage0Tokens(source);
  const start = source.indexOf("`");
  const end = source.lastIndexOf("`") + 1;
  const template = tokens.filter(token => token.kind === SyntaxKind.TemplateHead);
  expect(template).toEqual([{
    kind: SyntaxKind.TemplateHead,
    start,
    end,
  }]);
  expect(tokens.some(token => token.start > start && token.start < end)).toBe(false);
});
