import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { arrayLiteralElements } from "./eval-array";

/**
 * Expand call arguments that use statically-known array literal spreads.
 * Runtime array spreads need a length-aware copy/argument loop and are
 * rejected rather than being counted as one argument.
 */
export function expandSourceCallArguments(
  table: AstTable, firstArgument: number,
): number[] | undefined {
  const args: number[] = [];
  for (let argument = firstArgument; argument !== -1;
      argument = table.nextSiblings[argument]) {
    if (table.kinds[argument] !== SyntaxKind.SpreadElement) {
      args.push(argument);
      continue;
    }
    const source = table.firstChildren[argument];
    if (source < 0 || table.kinds[source] !== SyntaxKind.ArrayLiteralExpression)
      return undefined;
    const expanded = arrayLiteralElements(table, source);
    if (expanded === undefined) return undefined;
    for (const element of expanded) args.push(element);
  }
  return args;
}

export function sourceCallArguments(table: AstTable, call: number): number[] | undefined {
  if (call < 0 || table.kinds[call] !== SyntaxKind.CallExpression) return undefined;
  const callee = table.firstChildren[call];
  if (callee < 0) return undefined;
  return expandSourceCallArguments(table, table.nextSiblings[callee]);
}
