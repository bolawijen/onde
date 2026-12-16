import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { movImm, movFloatImm } from "./control-flow";
import { stringAddr } from "./tables";

export function stringLiteral(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  const table = index >= 0 ? expression as AstTable : undefined;
  if (table) {
    const text = astText(table, index).slice(1, -1);
    const value = table.kinds[index] === SyntaxKind.StringLiteral
      ? text.replace(/\\([\\'"nrt0])/g, (_, char: string) =>
          ({ n: "\n", r: "\r", t: "\t", "0": "\0" } as Record<string, string>)[char] ?? char)
      : text;
    stringAddr(dest, value, ctx);
    return true;
  }
  if (expression.kind === SyntaxKind.StringLiteral) {
    const text = (expression as ts.StringLiteral).text;
    stringAddr(dest, text.replace(/\\([\\'"nrt0])/g, (_, char: string) =>
      ({ n: "\n", r: "\r", t: "\t", "0": "\0" } as Record<string, string>)[char] ?? char), ctx);
    return true;
  }
  if (expression.kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    stringAddr(dest, (expression as ts.NoSubstitutionTemplateLiteral).text, ctx);
    return true;
  }
  return false;
}
export function literalNumber(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  const text = index >= 0
    ? astText(expression as AstTable, index)
    : (expression as ts.NumericLiteral).text;
  const value = Number(text.replace(/_/g, ""));
  if (Number.isSafeInteger(value)) movImm(dest, value, ctx);
  else movFloatImm(dest, value, ctx);
  return true;
}

export function booleanLiteral(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  const kind = index >= 0
    ? (expression as AstTable).kinds[index]
    : (expression as ts.Expression).kind;
  if (kind !== SyntaxKind.TrueKeyword && kind !== SyntaxKind.FalseKeyword) return false;
  movImm(dest, kind === SyntaxKind.TrueKeyword ? 1 : 0, ctx);
  return true;
}
