import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { argvIndex } from "./eval-strings";

export function isStringValueNode(table: AstTable, value: number): boolean {
  while (table.kinds[value] === SyntaxKind.ParenthesizedExpression)
    value = table.firstChildren[value];
  return argvIndex(table, value) !== undefined || table.kinds[value] === SyntaxKind.StringLiteral ||
    table.kinds[value] === SyntaxKind.NoSubstitutionTemplateLiteral;
}

export function isConditionalRuntimeString(table: AstTable, node: number): boolean {
  if (table.kinds[node] !== SyntaxKind.ConditionalExpression) return false;
  const condition = table.firstChildren[node];
  const whenTrue = table.nextSiblings[condition];
  const whenFalse = table.nextSiblings[whenTrue];
  return whenTrue !== -1 && whenFalse !== -1 &&
    isStringValueNode(table, whenTrue) && isStringValueNode(table, whenFalse);
}

export function isArgvRuntimeString(table: AstTable, node: number): boolean {
  if (table.kinds[node] === SyntaxKind.ElementAccessExpression)
    return argvIndex(table, node) !== undefined;
  return table.kinds[node] === SyntaxKind.BinaryExpression &&
    argvIndex(table, table.firstChildren[node]) !== undefined;
}

export function isRuntimeStringExpression(table: AstTable, node: number): boolean {
  return isConditionalRuntimeString(table, node) || isArgvRuntimeString(table, node);
}
