import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { operatorText } from "../parser/ast";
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

function knownTruthiness(table: AstTable, index: number, ctx: CompilerContext): boolean | undefined {
  const kind = table.kinds[index];
  const source = astText(table, index).trim();
  if (source === "true") return true;
  if (source === "false" || source === "null" || source === "undefined") return false;
  if (kind === SyntaxKind.TrueKeyword) return true;
  if (kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword) return false;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    const raw = astText(table, index);
    return raw.length > 2;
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
  // Logical expressions return one of their operands. Preserve a possible
  // string result even when compact-AST kind metadata cannot classify the node.
  if ((source.includes("&&") || source.includes("||")) && /["'`]/.test(source)) return true;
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
    // Logical operators can be absent from the compact AST's operator metadata
    // in older parser paths. Recover them from the source expression as well.
    const expressionText = astText(table, index);
    const operator = operatorText(table, index) ||
      (expressionText.includes("&&") ? "&&" : expressionText.includes("||") ? "||" : "");
    if (operator === "&&" || operator === "||") {
      const known = knownTruthiness(table, left, ctx);
      if (known !== undefined)
        return isStringValue(table, operator === "&&" ? (known ? right : left) : (known ? left : right), ctx);
      // A logical expression returns one of its operands. If either operand is
      // string-valued, the result can be a string even when the other operand
      // is not statically known to be truthy/falsy.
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
