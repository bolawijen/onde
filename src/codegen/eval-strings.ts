import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astText, astTextEquals } from "./ast-text";
import { numericLiteralValue } from "../parser/ast";

function argvArgument(table: AstTable, index: number): number | undefined {
  const base = table.firstChildren[index];
  const argument = table.nextSiblings[base];
  if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression || table.kinds[argument] !== SyntaxKind.NumericLiteral)
    return undefined;
  const object = table.firstChildren[base];
  const property = table.nextSiblings[object];
  if (astTextEquals(table, object, "Bun") !== true || astTextEquals(table, property, "argv") !== true) return undefined;
  return argument;
}

export function argvIndex(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.ElementAccessExpression) return undefined;
  const argument = argvArgument(table, index);
  if (argument === undefined) return undefined;
  const value = numericLiteralValue(table, argument);
  return Number.isSafeInteger(value) && value >= 2 ? value : undefined;
}

export function stringLiteralValue(table: AstTable, index: number): string | undefined {
  if (table.kinds[index] !== SyntaxKind.StringLiteral) return undefined;
  const literal = astText(table, index);
  if (literal.length < 2 || literal[0] !== '"' && literal[0] !== "'" ||
      literal[literal.length - 1] !== literal[0]) return undefined;
  return literal.slice(1, -1);
}

