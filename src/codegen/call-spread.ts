import type { AstTable } from "../parser/ast";
import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { arrayLiteralElements } from "./eval-array";

/**
 * Expand call arguments that use statically-known array literal spreads.
 * Runtime array spreads need a length-aware copy/argument loop and are
 * rejected rather than being counted as one argument.
 */
function appendSourceCallArgument(
  table: AstTable,
  argument: number,
  args: number[],
  depth: number,
): boolean {
  if (depth > 64) return false;
  if (table.kinds[argument] === SyntaxKind.OmittedExpression) return false;
  if (table.kinds[argument] !== SyntaxKind.SpreadElement) {
    args.push(argument);
    return true;
  }

  const source = table.firstChildren[argument];
  if (source < 0 || table.kinds[source] !== SyntaxKind.ArrayLiteralExpression)
    return false;

  const elements = arrayLiteralElements(table, source);
  if (elements === undefined) return false;
  for (let index = 0; index < elements.length; index++) {
    if (!appendSourceCallArgument(table, elements[index], args, depth + 1))
      return false;
  }
  return true;
}

/**
 * Expand nested spreads from statically-known array literals.
 * Runtime spreads and sparse array elements need a length-aware copy loop and
 * are rejected instead of being counted as a single argument.
 */
export function expandSourceCallArguments(
  table: AstTable, firstArgument: number,
): number[] | undefined {
  const args: number[] = [];
  for (let argument = firstArgument; argument !== -1;
      argument = table.nextSiblings[argument]) {
    if (!appendSourceCallArgument(table, argument, args, 0)) return undefined;
  }
  return args;
}

export function sourceCallArguments(table: AstTable, call: number): number[] | undefined {
  if (call < 0 || table.kinds[call] !== SyntaxKind.CallExpression) return undefined;
  const callee = table.firstChildren[call];
  if (callee < 0) return undefined;
  return expandSourceCallArguments(table, table.nextSiblings[callee]);
}

function flattenTypeScriptArray(
  expression: ts.ArrayLiteralExpression, depth = 0,
): ts.Expression[] | undefined {
  if (depth > 64) return undefined;
  const elements: ts.Expression[] = [];
  for (const element of expression.elements) {
    if (element.kind !== SyntaxKind.SpreadElement) {
      elements.push(element);
      continue;
    }
    const source = (element as ts.SpreadElement).expression;
    if (source.kind !== SyntaxKind.ArrayLiteralExpression) return undefined;
    const nested = flattenTypeScriptArray(source as ts.ArrayLiteralExpression, depth + 1);
    if (nested === undefined) return undefined;
    for (const nestedElement of nested) elements.push(nestedElement);
  }
  return elements;
}

/** TypeScript-AST equivalent of sourceCallArguments for the compatibility frontend. */
export function typeScriptCallArguments(call: ts.CallExpression): ts.Expression[] | undefined {
  const args: ts.Expression[] = [];
  for (const argument of call.arguments) {
    if (argument.kind !== SyntaxKind.SpreadElement) {
      args.push(argument);
      continue;
    }
    const source = (argument as ts.SpreadElement).expression;
    if (source.kind !== SyntaxKind.ArrayLiteralExpression) return undefined;
    const expanded = flattenTypeScriptArray(source as ts.ArrayLiteralExpression);
    if (expanded === undefined ||
        expanded.some(element => element.kind === SyntaxKind.OmittedExpression))
      return undefined;
    for (const element of expanded) args.push(element);
  }
  return args;
}
