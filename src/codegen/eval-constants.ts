import { SyntaxKind } from "../parser/syntax";
import { AST_FLAG_OPTIONAL_ACCESS, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readNumericConstant } from "../name";
import { namespaceConstant } from "./context";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";
import { numericLiteralValue } from "../parser/ast";

function constantIdentifier(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  if (astTextEquals(table, index, "undefined") || astTextEquals(table, index, "NaN")) return Number.NaN;
  if (astTextEquals(table, index, "Infinity")) return Number.POSITIVE_INFINITY;
  return readNumericConstant(astNameId(table, index, ctx), ctx);
}

function constantPrefix(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const operator = table.operatorKinds[index];
  const value = constantNumber(table, table.firstChildren[index], ctx);
  if (value === undefined) return undefined;
  if (operator === SyntaxKind.PlusToken) return value;
  if (operator === SyntaxKind.MinusToken) return -value;
  return undefined;
}

function constantBinaryValue(left: number, right: number, operator: number): number | undefined {
  if (operator === SyntaxKind.PlusToken) return left + right;
  if (operator === SyntaxKind.MinusToken) return left - right;
  if (operator === SyntaxKind.AsteriskToken) return left * right;
  if (operator === SyntaxKind.SlashToken) return left / right;
  if (operator === SyntaxKind.PercentToken) return left % right;
  if (operator === SyntaxKind.AsteriskAsteriskToken) return left ** right;
  if (operator === SyntaxKind.BarToken) return left | right;
  if (operator === SyntaxKind.AmpersandToken) return left & right;
  if (operator === SyntaxKind.CaretToken) return left ^ right;
  if (operator === SyntaxKind.LessThanLessThanToken) return left << right;
  if (operator === SyntaxKind.GreaterThanGreaterThanToken) return left >> right;
  if (operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return left >>> right;
  return undefined;
}

function constantBinary(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const leftValue = constantNumber(table, table.firstChildren[index], ctx);
  const rightValue = constantNumber(table, table.nextSiblings[table.firstChildren[index]], ctx);
  if (leftValue === undefined || rightValue === undefined) return undefined;
  return constantBinaryValue(leftValue, rightValue, table.operatorKinds[index]);
}

export function constantNumber(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral)
    return numericLiteralValue(table, index);
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword)
    return Number.NaN;
  if (kind === SyntaxKind.Identifier)
    return constantIdentifier(table, index, ctx);
  if (kind === SyntaxKind.PropertyAccessExpression) {
    if ((table.flags[index] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
    const receiver = table.firstChildren[index];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    if (receiver < 0 || property < 0 ||
        table.kinds[receiver] !== SyntaxKind.Identifier ||
        table.kinds[property] !== SyntaxKind.Identifier) return undefined;
    const namespaceId = astNameId(table, receiver, ctx);
    const memberId = astNameId(table, property, ctx);
    if (namespaceId < 0 || memberId < 0) return undefined;
    const constantId = namespaceConstant(namespaceId, memberId, ctx);
    return constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
  }
  if (kind === SyntaxKind.ParenthesizedExpression)
    return constantNumber(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression)
    return constantPrefix(table, index, ctx);
  if (kind === SyntaxKind.BinaryExpression)
    return constantBinary(table, index, ctx);
  return undefined;
}
