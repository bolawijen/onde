import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { operatorText } from "../parser/ast";
import { readIntern, readNumericConstant } from "../name";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";

function constantIdentifier(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const name = astText(table, index);
  if (name === "undefined" || name === "NaN") return Number.NaN;
  if (name === "Infinity") return Number.POSITIVE_INFINITY;
  return readNumericConstant(readIntern(name, ctx), ctx);
}

function constantPrefix(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const operator = operatorText(table, index);
  const value = constantNumber(table, table.firstChildren[index], ctx);
  if (value === undefined) return undefined;
  if (operator === "+") return value;
  if (operator === "-") return -value;
  return undefined;
}

function constantBinaryValue(left: number, right: number, operator: string): number | undefined {
  if (operator === "+") return left + right;
  if (operator === "-") return left - right;
  if (operator === "*") return left * right;
  if (operator === "/") return left / right;
  if (operator === "%") return left % right;
  if (operator === "**") return left ** right;
  if (operator === "|") return left | right;
  if (operator === "&") return left & right;
  if (operator === "^") return left ^ right;
  if (operator === "<<") return left << right;
  if (operator === ">>") return left >> right;
  if (operator === ">>>") return left >>> right;
  return undefined;
}

function constantBinary(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const leftValue = constantNumber(table, table.firstChildren[index], ctx);
  const rightValue = constantNumber(table, table.nextSiblings[table.firstChildren[index]], ctx);
  if (leftValue === undefined || rightValue === undefined) return undefined;
  return constantBinaryValue(leftValue, rightValue, operatorText(table, index));
}

export function constantNumber(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral)
    return Number(astText(table, index).replace(/_/g, ""));
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword)
    return Number.NaN;
  if (kind === SyntaxKind.Identifier)
    return constantIdentifier(table, index, ctx);
  if (kind === SyntaxKind.ParenthesizedExpression)
    return constantNumber(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression)
    return constantPrefix(table, index, ctx);
  if (kind === SyntaxKind.BinaryExpression)
    return constantBinary(table, index, ctx);
  return undefined;
}
