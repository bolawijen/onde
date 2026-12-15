import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { operatorText } from "../parser/ast";

export function needsRaxSave(table: AstTable, index: number): boolean {
  if (table.kinds[index] === SyntaxKind.CallExpression) return true;
  if (table.kinds[index] === SyntaxKind.BinaryExpression) {
    const operator = operatorText(table, index);
    if (operator === "/" || operator === "%") return true;
  }
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child])
    if (needsRaxSave(table, child)) return true;
  return false;
}

