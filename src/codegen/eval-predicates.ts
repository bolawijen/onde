import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { nodeLength, operatorText } from "../parser/ast";
import { readIntern, readNameId, readNameLocation } from "../name";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { constantNumber } from "./eval-constants";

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

export function knownTruthiness(table: AstTable, index: number, ctx: CompilerContext): boolean | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.TrueKeyword) return true;
  if (kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword) return false;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    return nodeLength(table, index) > 2;
  }
  if (kind === SyntaxKind.NumericLiteral) {
    const value = constantNumber(table, index, ctx);
    return value === undefined ? undefined : !!value;
  }
  if (kind === SyntaxKind.ParenthesizedExpression)
    return knownTruthiness(table, table.firstChildren[index], ctx);
  return undefined;
}

export function isStringValue(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const source = astText(table, index).trim();
  const kind = table.kinds[index];
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression) return true;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return isStringValue(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[index];
    const whenTrue = condition >= 0 ? table.nextSiblings[condition] : -1;
    const whenFalse = whenTrue >= 0 ? table.nextSiblings[whenTrue] : -1;
    if (whenTrue < 0 || whenFalse < 0) return false;
    const known = knownTruthiness(table, condition, ctx);
    return known === true ? isStringValue(table, whenTrue, ctx)
      : known === false ? isStringValue(table, whenFalse, ctx)
      : isStringValue(table, whenTrue, ctx) && isStringValue(table, whenFalse, ctx);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[index];
    const right = left >= 0 ? table.nextSiblings[left] : -1;
    if (left < 0 || right < 0) return false;
    const operator = operatorText(table, index);
    const andAt = source.indexOf("&&");
    const orAt = source.indexOf("||");
    const logical = operator === "&&" || operator === "||" ? operator
      : andAt >= 0 ? "&&" : orAt >= 0 ? "||" : "";
    if (logical !== "") {
      const known = knownTruthiness(table, left, ctx);
      if (known !== undefined)
        return isStringValue(table, logical === "&&" ? (known ? right : left) : (known ? left : right), ctx);
      // If compact operator metadata is unavailable, still resolve a literal
      // left operand against the source-backed right operand.
      const split = logical === "&&" ? andAt : orAt;
      const leftText = source.slice(0, split).trim();
      const rightText = source.slice(split + 2).trim();
      if (leftText === "true" || leftText === "false") {
        const selectsRight = logical === "&&" ? leftText === "true" : leftText === "false";
        const selectedText = selectsRight ? rightText : leftText;
        return selectedText.startsWith('"') || selectedText.startsWith("'") ||
          selectedText.startsWith("`") || isStringValue(table, selectsRight ? right : left, ctx);
      }
      return isStringValue(table, left, ctx) || isStringValue(table, right, ctx);
    }
  }
  if (kind === SyntaxKind.Identifier)
    return !!ctx.runtimeStringVars[readIntern(astText(table, index), ctx)];
  return false;
}

export function isBooleanOperandSupported(table: AstTable, index: number, ctx: CompilerContext): boolean {
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword) return true;
  if (kind === SyntaxKind.Identifier) {
    const name = astText(table, index);
    const id = readIntern(name, ctx);
    return name === "undefined" || constantNumber(table, index, ctx) !== undefined ||
      id >= 0 && (readNameLocation(id, ctx) !== undefined || readNameId(id, ctx) !== undefined);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression && (operatorText(table, index) === "+" || operatorText(table, index) === "-"))
    return isBooleanOperandSupported(table, table.firstChildren[index], ctx);
  return false;
}

export function isBooleanConditionSupported(table: AstTable, index: number, ctx: CompilerContext): boolean {
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  if (table.kinds[index] !== SyntaxKind.BinaryExpression) return isBooleanOperandSupported(table, index, ctx);
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = operatorText(table, index);
  if (operator === "&&" || operator === "||")
    return isBooleanConditionSupported(table, left, ctx) &&
      isBooleanConditionSupported(table, right, ctx);
  if (operator === "==" || operator === "===" || operator === "!=" || operator === "!==" ||
      operator === "<" || operator === "<=" || operator === ">" || operator === ">=")
    return isBooleanOperandSupported(table, left, ctx) &&
      isBooleanOperandSupported(table, right, ctx);
  return false;
}
