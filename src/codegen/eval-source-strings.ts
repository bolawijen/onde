import * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { operatorText } from "../parser/ast";
import type { CompilerContext } from "./context";
import { readIntern, readInternText } from "../name";
import { readU32 } from "./args";
import { astText } from "./ast-text";

function decodeEscapes(value: string): string {
  return value.replace(/\\([\\'"nrt0])/g, (_, char: string) =>
    ({ n: "\n", r: "\r", t: "\t", "0": "\0" } as Record<string, string>)[char] ?? char);
}

function parseStringLiteral(source: string, template: boolean): string | undefined {
  const parsed = ts.createSourceFile(
    "onde-source-string.ts",
    `const __onde_source_string = (${source});`,
    ts.ScriptTarget.Latest,
    true,
  );
  const statement = parsed.statements[0];
  if (!statement || !ts.isVariableStatement(statement)) return undefined;
  const initializer = statement.declarationList.declarations[0]?.initializer;
  if (!initializer) return undefined;
  if (template && ts.isNoSubstitutionTemplateLiteral(initializer)) return decodeEscapes(initializer.text);
  if (!template && ts.isStringLiteral(initializer)) return decodeEscapes(initializer.text);
  return undefined;
}

function decodeTemplateSegment(raw: string): string | undefined {
  return parseStringLiteral(`\`${raw}\``, true);
}

// Evaluate compile-time source-table strings without lowering them as pointers.
// The recursive path is intentionally limited to '+' with two known strings;
// runtime concatenation remains unsupported by the arithmetic lowerer.
export function evalSourceString(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): string | undefined {
  if (index < 0 || depth > 64) return undefined;
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];
  const kind = table.kinds[node];

  if (kind === SyntaxKind.StringLiteral)
    return parseStringLiteral(astText(table, node), false);
  if (kind === SyntaxKind.NoSubstitutionTemplateLiteral)
    return parseStringLiteral(astText(table, node), true);

  if (kind === SyntaxKind.Identifier) {
    const id = readIntern(astText(table, node), ctx);
    const stored = id === -1 ? undefined : readU32(ctx.stringVals, id);
    return stored === undefined || stored === 0 ? undefined : readInternText(stored - 1, ctx);
  }

  if (kind === SyntaxKind.BinaryExpression && operatorText(table, node) === "+") {
    const left = table.firstChildren[node];
    const right = left === -1 ? -1 : table.nextSiblings[left];
    if (left === -1 || right === -1) return undefined;
    const leftString = evalSourceString(table, left, ctx, depth + 1);
    if (leftString === undefined) return undefined;
    const rightString = evalSourceString(table, right, ctx, depth + 1);
    return rightString === undefined ? undefined : leftString + rightString;
  }

  if (kind === SyntaxKind.TemplateExpression) {
    const head = table.firstChildren[node];
    if (head === -1 || table.kinds[head] !== SyntaxKind.TemplateHead) return undefined;
    const headText = astText(table, head);
    if (headText.length < 3) return undefined;
    const decodedHead = decodeTemplateSegment(headText.slice(1, -2));
    if (decodedHead === undefined) return undefined;
    let result = decodedHead;
    for (let span = table.nextSiblings[head]; span !== -1; span = table.nextSiblings[span]) {
      if (table.kinds[span] !== SyntaxKind.TemplateSpan) return undefined;
      const expression = table.firstChildren[span];
      const tail = expression === -1 ? -1 : table.nextSiblings[expression];
      if (expression === -1 || tail === -1) return undefined;
      const value = evalSourceString(table, expression, ctx, depth + 1);
      if (value === undefined) return undefined;
      const tailKind = table.kinds[tail];
      const tailText = astText(table, tail);
      const segment = tailKind === SyntaxKind.TemplateTail ? tailText.slice(1, -1) :
        tailKind === SyntaxKind.TemplateMiddle ? tailText.slice(1, -2) : undefined;
      if (segment === undefined) return undefined;
      const decoded = decodeTemplateSegment(segment);
      if (decoded === undefined) return undefined;
      result += value + decoded;
    }
    return result;
  }

  return undefined;
}
