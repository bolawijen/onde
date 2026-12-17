import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";

export function arrayLiteralElements(
  table: AstTable, node: number, depth = 0,
): number[] | undefined {
  if (node < 0 || table.kinds[node] !== SyntaxKind.ArrayLiteralExpression || depth > 64)
    return undefined;
  const elements: number[] = [];
  for (let current = table.firstChildren[node]; current !== -1; current = table.nextSiblings[current]) {
    if (table.kinds[current] !== SyntaxKind.SpreadElement) {
      elements.push(current);
      continue;
    }
    const spread = table.firstChildren[current];
    // Expand only nested literal sources. Identifier spreads require a runtime
    // length/capacity-aware copy loop and must not be treated as one element.
    if (spread < 0 || table.kinds[spread] !== SyntaxKind.ArrayLiteralExpression)
      return undefined;
    const nested = arrayLiteralElements(table, spread, depth + 1);
    if (nested === undefined) return undefined;
    for (const element of nested) elements.push(element);
  }
  return elements;
}

export function arrayElementTotal(list: AstTable, node: number): number {
  const expanded = arrayLiteralElements(list, node);
  if (expanded !== undefined) return expanded.length;
  let count = 0;
  for (let current = list.firstChildren[node]; current !== -1; current = list.nextSiblings[current]) count++;
  return count;
}
