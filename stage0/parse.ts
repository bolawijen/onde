import * as ts from "typescript";
import { readFile } from "node:fs/promises";
import { Bytes } from "../node_modules/bytes";
import { createParseContext } from "../node_modules/parser/parse";
import { syntaxKindForText } from "../node_modules/parser/lexer";
import type { ParseContext } from "../node_modules/parser/lexer";
import { SyntaxKind } from "../node_modules/syntax";

function tokenKind(kind: ts.SyntaxKind): number {
  switch (kind) {
    case ts.SyntaxKind.Identifier: return SyntaxKind.Identifier;
    case ts.SyntaxKind.NumericLiteral: return SyntaxKind.NumericLiteral;
    case ts.SyntaxKind.BigIntLiteral: return SyntaxKind.BigIntLiteral;
    case ts.SyntaxKind.StringLiteral: return SyntaxKind.StringLiteral;
    case ts.SyntaxKind.RegularExpressionLiteral: return SyntaxKind.RegularExpressionLiteral;
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral: return SyntaxKind.NoSubstitutionTemplateLiteral;
    case ts.SyntaxKind.TemplateHead: return SyntaxKind.TemplateHead;
    case ts.SyntaxKind.TemplateMiddle: return SyntaxKind.TemplateMiddle;
    case ts.SyntaxKind.TemplateTail: return SyntaxKind.TemplateTail;
    case ts.SyntaxKind.DotDotDotToken: return SyntaxKind.DotDotDotToken;
    case ts.SyntaxKind.DoKeyword: return SyntaxKind.DoKeyword;
  }
  const mapped = syntaxKindForText(ts.tokenToString(kind) ?? "");
  if (mapped >= 0) return mapped;
  if (kind >= ts.SyntaxKind.FirstKeyword && kind <= ts.SyntaxKind.LastKeyword)
    return SyntaxKind.Identifier;
  throw new SyntaxError("unsupported token " + ts.SyntaxKind[kind]);
}

/** Walk concrete tokens, including punctuation omitted by forEachChild. */
export function adaptSourceFile(file: ts.SourceFile): ParseContext {
  const text = file.text;
  const parseCtx = createParseContext(new Bytes(new TextEncoder().encode(text)));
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

  const pending: ts.Node[] = [file];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.kind === ts.SyntaxKind.EndOfFileToken || ts.isJSDoc(node)) continue;
    if (ts.isToken(node)) {
      kinds.push(tokenKind(node.kind));
      starts.push(byteOffset(node.getStart(file)));
      ends.push(byteOffset(node.end));
      continue;
    }
    const children = node.getChildren(file);
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
  }
  return parseCtx;
}

export async function readModule(path: string): Promise<ParseContext> {
  const source = await readFile(path, "utf8");
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false) as ts.SourceFile & {
    readonly parseDiagnostics: readonly ts.Diagnostic[];
  };
  const first = file.parseDiagnostics[0];
  if (first) {
    const pos = file.getLineAndCharacterOfPosition(first.start ?? 0);
    const message = ts.flattenDiagnosticMessageText(first.messageText, "\n");
    throw new SyntaxError(`${path}:${pos.line + 1}:${pos.character + 1}: ${message}`);
  }
  return adaptSourceFile(file);
}
