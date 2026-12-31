import { createSourceFile, forEachChildRecursively } from "./compiler/parser";
import { createScanner, getLineAndCharacterOfPosition, skipTrivia, tokenToString } from "./compiler/scanner";
import { ScriptTarget, SyntaxKind as ParserKind } from "./compiler/types";
import type { SourceFile } from "./compiler/types";
import { flattenDiagnosticMessageText } from "./compiler/program";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { Bytes } from "../node_modules/bytes";
import { createParseContext } from "../node_modules/parser/parse";
import { syntaxKindForText } from "../node_modules/parser/lexer";
import type { ParseContext } from "../node_modules/parser/lexer";
import { SyntaxKind } from "../node_modules/syntax";

function tokenKind(kind: ParserKind): number {
  switch (kind) {
    case ParserKind.Identifier: return SyntaxKind.Identifier;
    case ParserKind.NumericLiteral: return SyntaxKind.NumericLiteral;
    case ParserKind.BigIntLiteral: return SyntaxKind.BigIntLiteral;
    case ParserKind.StringLiteral: return SyntaxKind.StringLiteral;
    case ParserKind.RegularExpressionLiteral: return SyntaxKind.RegularExpressionLiteral;
    case ParserKind.NoSubstitutionTemplateLiteral: return SyntaxKind.NoSubstitutionTemplateLiteral;
    case ParserKind.TemplateHead: return SyntaxKind.TemplateHead;
    case ParserKind.TemplateMiddle: return SyntaxKind.TemplateMiddle;
    case ParserKind.TemplateTail: return SyntaxKind.TemplateTail;
    case ParserKind.DotDotDotToken: return SyntaxKind.DotDotDotToken;
    case ParserKind.DoKeyword: return SyntaxKind.DoKeyword;
  }
  const mapped = syntaxKindForText(tokenToString(kind) ?? "");
  if (mapped >= 0) return mapped;
  if (kind >= ParserKind.FirstKeyword && kind <= ParserKind.LastKeyword)
    return SyntaxKind.Identifier;
  throw new SyntaxError("unsupported token " + (ParserKind[kind] ?? "UnknownToken"));
}

/** Feed a Stage0 syntax tree into the byte-oriented selfhost reader. */
export function adaptSourceFile(file: SourceFile): ParseContext {
  const text = file.text;
  const source = new TextEncoder().encode(text);
  const parseCtx = createParseContext(Bytes(source));
  const kinds = parseCtx.tokenKinds = new Bytes();
  const starts: number[] = parseCtx.tokenStarts = [];
  const ends: number[] = parseCtx.tokenEnds = [];
  let character = 0;
  let offset = 0;

  // TypeScript positions count UTF-16 code units. Advance once across the
  // entire file, including trivia, to produce Onde's UTF-8 byte spans.
  function byteOffset(end: number): number {
    while (character < end) {
      const code = text.codePointAt(character)!;
      character += code > 0xffff ? 2 : 1;
      offset += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    }
    return offset;
  }

  function append(kind: ParserKind, start: number, end: number): void {
    kinds.push(tokenKind(kind));
    starts.push(byteOffset(start));
    ends.push(byteOffset(end));
  }

  // The parser keeps identifiers, literals and operators as leaves. Keywords
  // and delimiters such as "const", "(" and ";" can lie between those leaves.
  const scanner = createScanner(file.languageVersion, true, file.languageVariant);
  let cursor = 0;
  function appendGap(end: number): void {
    if (cursor >= end) return;
    scanner.setText(text, cursor, end - cursor);
    for (let kind = scanner.scan(); kind !== ParserKind.EndOfFileToken; kind = scanner.scan()) {
      append(kind, scanner.getTokenStart(), scanner.getTokenEnd());
    }
  }

  forEachChildRecursively(file, node => {
    if (node.kind === ParserKind.TemplateExpression) {
      appendGap(node.pos);
      append(ParserKind.TemplateHead, skipTrivia(text, node.pos), node.end);
      cursor = node.end;
      return "skip";
    }
    if (node.kind > ParserKind.LastToken || node.kind === ParserKind.EndOfFileToken) return;
    appendGap(node.pos);
    append(node.kind, skipTrivia(text, node.pos), node.end);
    cursor = node.end;
  });
  appendGap(text.length);
  return parseCtx;
}

function parseModuleSource(path: string, source: string): ParseContext {
  const file = createSourceFile(path, source, ScriptTarget.Latest);
  const first = file.parseDiagnostics[0];
  if (first) {
    const pos = getLineAndCharacterOfPosition(file, first.start ?? 0);
    const message = flattenDiagnosticMessageText(first.messageText, "\n");
    throw new SyntaxError(`${path}:${pos.line + 1}:${pos.character + 1}: ${message}`);
  }
  return adaptSourceFile(file);
}

export function readModuleSync(path: string): ParseContext {
  return parseModuleSource(path, readFileSync(path, "utf8"));
}

export async function readModule(path: string): Promise<ParseContext> {
  return parseModuleSource(path, await readFile(path, "utf8"));
}
