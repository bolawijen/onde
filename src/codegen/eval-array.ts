import type { AstTable } from "../parser/ast";

export function arrayElementTotal(list: AstTable, node: number): number {
  let count = 0;
  for (let current = list.firstChildren[node]; current !== -1; current = list.nextSiblings[current]) count++;
  return count;
}
