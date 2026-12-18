import { AST_FLAG_CONST, operatorText } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { readIntern } from "../name";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { evalSourceString } from "./tables";
import { constantNumber } from "./eval-constants";

function isConstStringBinding(table: AstTable, nameId: number): boolean {
  if (nameId < 0) return false;
  for (let node = 0; node < table.nodeCount; node++) {
    if (table.kinds[node] !== SyntaxKind.VariableDeclarationList ||
        (table.flags[node] & AST_FLAG_CONST) === 0) continue;
    for (let declaration = table.firstChildren[node]; declaration !== -1;
        declaration = table.nextSiblings[declaration]) {
      if (table.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
      const name = table.firstChildren[declaration];
      if (name !== -1 && table.kinds[name] === SyntaxKind.Identifier &&
          readIntern(astText(table, name), { ...({} as CompilerContext) } as CompilerContext) === nameId)
        return true;
    }
  }
  return false;
}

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
    return isConstStringBinding(table, readIntern(astText(table, node), ctx));
  if (kind === SyntaxKind.BinaryExpression && operatorText(table, node) === "+") {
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
