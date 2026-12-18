import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { astLiteralIsValid, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { astLiteralText } from "./ast-text";
import { movImm, movFloatImm } from "./control-flow";
import { stringAddr } from "./tables";

function decodeStringEscapes(text: string): string {
  let result = "";
  for (let index = 0; index < text.length; index++) {
    const current = text[index];
    if (current !== "\\" || index + 1 >= text.length) {
      result += current;
      continue;
    }
    const escaped = text[index + 1];
    if (escaped === "\\" || escaped === "'" || escaped === '"') {
      result += escaped;
      index++;
    } else if (escaped === "n") {
      result += "\n";
      index++;
    } else if (escaped === "r") {
      result += "\r";
      index++;
    } else if (escaped === "t") {
      result += "\t";
      index++;
    } else if (escaped === "0") {
      result += "\0";
      index++;
    } else result += current;
  }
  return result;
}

export function stringLiteral(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  const table = index >= 0 ? expression as AstTable : undefined;
  if (table) {
    if (!astLiteralIsValid(table, index)) return false;
    stringAddr(dest, astLiteralText(table, index), ctx);
    return true;
  }
  if (expression.kind === SyntaxKind.StringLiteral) {
    const text = (expression as ts.StringLiteral).text;
    stringAddr(dest, decodeStringEscapes(text), ctx);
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
  const value = index >= 0
    ? numericLiteralValue(expression as AstTable, index)
    : Number((expression as ts.NumericLiteral).text.replace(/_/g, ""));
  if (value === value && value % 1 === 0 &&
      value >= -9007199254740991 && value <= 9007199254740991)
    movImm(dest, value, ctx);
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
