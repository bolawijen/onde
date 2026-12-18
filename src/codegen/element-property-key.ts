import { AST_FLAG_CONST } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { readIntern } from "../name";
import { astText, astNameId } from "./ast-text";
import type { CompilerContext } from "./context";
import { evalSourceString } from "./tables";
import { constantNumber } from "./eval-constants";

function isStaticStringKeyExpression(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): boolean {
  if (index < 0 || depth > 64) return false;
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression) {
    node = table.firstChildren[node];
    if (node < 0) return false;
  }
  const kind = table.kinds[node];
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral)
    return true;
  if (kind === SyntaxKind.Identifier)
    return evalSourceString(table, node, ctx) !== undefined;
  if (kind === SyntaxKind.BinaryExpression && table.operatorKinds[node] === SyntaxKind.PlusToken) {
    const left = table.firstChildren[node];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    return left >= 0 && right >= 0 &&
      isStaticStringKeyExpression(table, left, ctx, depth + 1) &&
      isStaticStringKeyExpression(table, right, ctx, depth + 1);
  }
  return false;
}

export function staticElementPropertyKey(
  table: AstTable, index: number, ctx: CompilerContext,
): string | undefined {
  if (isStaticStringKeyExpression(table, index, ctx)) {
    const stringValue = evalSourceString(table, index, ctx);
    if (stringValue !== undefined) return stringValue;
  }
  const numericValue = constantNumber(table, index, ctx);
  return numericValue !== undefined && Number.isFinite(numericValue)
    ? String(numericValue)
    : undefined;
}
