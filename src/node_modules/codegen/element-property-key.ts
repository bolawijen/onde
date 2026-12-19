import { AST_FLAG_CONST } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { astNameId } from "./ast-text";
import type { CompilerContext } from "./context";
import { evalSourceString } from "./tables";
import { constantNumber } from "./eval-constants";

function isConstStringBinding(table: AstTable, nameId: number, ctx: CompilerContext): boolean {
  if (nameId < 0) return false;
  let declarationCount = 0;
  let moduleConstFound = false;
  for (let node = 0; node < table.nodeCount; node++) {
    const kind = table.kinds[node];
    if (kind === SyntaxKind.VariableDeclaration) {
      const name = table.firstChildren[node];
      if (name < 0 || table.kinds[name] !== SyntaxKind.Identifier ||
          astNameId(table, name, ctx) !== nameId) continue;
      declarationCount++;
      let statement = table.owners[node];
      if (statement >= 0 && table.kinds[statement] === SyntaxKind.VariableDeclarationList)
        statement = table.owners[statement];
      if (statement < 0 || table.kinds[statement] !== SyntaxKind.VariableStatement ||
          (table.flags[statement] & AST_FLAG_CONST) === 0 || table.owners[statement] !== 0)
        return false;
      moduleConstFound = true;
      continue;
    }
    if (kind === SyntaxKind.Parameter || kind === SyntaxKind.FunctionDeclaration ||
        kind === SyntaxKind.FunctionExpression || kind === SyntaxKind.ClassDeclaration ||
        kind === SyntaxKind.ClassExpression) {
      const name = table.firstChildren[node];
      if (name >= 0 && table.kinds[name] === SyntaxKind.Identifier &&
          astNameId(table, name, ctx) === nameId)
        return false;
    }
  }
  return moduleConstFound && declarationCount === 1;
}

function isStaticStringKeyExpression(
  table: AstTable, index: number, ctx: CompilerContext, depth: number,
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
    return isConstStringBinding(table, astNameId(table, node, ctx), ctx) &&
      evalSourceString(table, node, ctx) !== undefined;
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
  if (isStaticStringKeyExpression(table, index, ctx, 0)) {
    const stringValue = evalSourceString(table, index, ctx);
    if (stringValue !== undefined) return stringValue;
  }
  const numericValue = constantNumber(table, index, ctx);
  return numericValue !== undefined && Number.isFinite(numericValue)
    ? String(numericValue)
    : undefined;
}
