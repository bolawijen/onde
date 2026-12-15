import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";

export function literalNullishness(expr: ts.Expression): boolean | undefined {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return literalNullishness((expr as ts.ParenthesizedExpression).expression);
  if (expr.kind === SyntaxKind.NullKeyword) return true;
  if (expr.kind === SyntaxKind.Identifier && identifierText(expr as ts.Identifier) === "undefined") return true;
  if ([
    SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.NumericLiteral,
    SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.ArrayLiteralExpression,
    SyntaxKind.ObjectLiteralExpression, SyntaxKind.FunctionExpression, SyntaxKind.ArrowFunction,
  ].includes(expr.kind)) return false;
  return undefined;
}
