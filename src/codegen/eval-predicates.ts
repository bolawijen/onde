import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_LOGICAL_AND, AST_FLAG_LOGICAL_OR, numericLiteralIsSafeInteger } from "../parser/ast";
import { readNameId, readNameLocation } from "../name";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";
import { argvIndex } from "./eval-strings";
import { constantNumber } from "./eval-constants";
import { evalSourceString } from "./tables";
import { tableTypeof } from "./call-types";
import { isIntegerExpression } from "./eval-integers";

export function literalNullishness(expr: ts.Expression): boolean | undefined {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return literalNullishness((expr as ts.ParenthesizedExpression).expression);
  if (expr.kind === SyntaxKind.NullKeyword) return true;
  if (expr.kind === SyntaxKind.Identifier && identifierText(expr as ts.Identifier) === "undefined") return true;
  const kind = expr.kind;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression || kind === SyntaxKind.FunctionExpression ||
      kind === SyntaxKind.ArrowFunction) return false;
  return undefined;
}

export function knownTruthiness(table: AstTable, index: number, ctx: CompilerContext): boolean | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.TrueKeyword) return true;
  if (kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword) return false;
  if (kind === SyntaxKind.Identifier && astTextEquals(table, index, "undefined") === true) return false;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return knownTruthiness(table, table.firstChildren[index], ctx);

  const string = evalSourceString(table, index, ctx);
  if (string !== undefined) return string.length > 0;

  const numeric = constantNumber(table, index, ctx);
  if (numeric !== undefined) return numeric !== 0 && numeric === numeric;
  return undefined;
}

export function isStringValue(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.ElementAccessExpression && argvIndex(table, index) !== undefined) return true;
  if (kind === SyntaxKind.CallExpression) {
    const callee = table.firstChildren[index];
    if (callee >= 0 && table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
      const receiver = table.firstChildren[callee];
      const property = receiver >= 0 ? table.nextSiblings[receiver] : -1;
      if (receiver >= 0 && property >= 0 &&
          (astTextEquals(table, property, "slice") || astTextEquals(table, property, "substring")) &&
          isStringValue(table, receiver, ctx)) return true;
    }
  }
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression || kind === SyntaxKind.TypeOfExpression) return true;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return isStringValue(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[index];
    const whenTrue = condition >= 0 ? table.nextSiblings[condition] : -1;
    const whenFalse = whenTrue >= 0 ? table.nextSiblings[whenTrue] : -1;
    if (whenTrue < 0 || whenFalse < 0) return false;
    const known = knownTruthiness(table, condition, ctx);
    if (known === true) return isStringValue(table, whenTrue, ctx);
    if (known === false) return isStringValue(table, whenFalse, ctx);
    if (!isStringValue(table, whenTrue, ctx)) return false;
    return isStringValue(table, whenFalse, ctx);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[index];
    const right = left >= 0 ? table.nextSiblings[left] : -1;
    if (left < 0 || right < 0) return false;
    if (table.operatorKinds[index] === SyntaxKind.PlusToken)
      if (!isStringValue(table, left, ctx)) return false;
      return isStringValue(table, right, ctx);
    const flags = table.flags[index];
    if (flags & (AST_FLAG_LOGICAL_AND | AST_FLAG_LOGICAL_OR)) {
      const isAnd = (flags & AST_FLAG_LOGICAL_AND) !== 0;
      const known = knownTruthiness(table, left, ctx);
      if (known !== undefined)
        return isStringValue(table, isAnd ? (known ? right : left) : (known ? left : right), ctx);
      return isStringValue(table, left, ctx) && isStringValue(table, right, ctx);
    }
  }
  if (kind === SyntaxKind.Identifier) {
    const id = astNameId(table, index, ctx);
    if (id < 0) return false;
    if (ctx.runtimeStringVars[id]) return true;
    return evalSourceString(table, index, ctx) !== undefined;
  }
  if (kind === SyntaxKind.ElementAccessExpression) {
    const receiver = table.firstChildren[index];
    if (receiver >= 0 && table.kinds[receiver] === SyntaxKind.Identifier) {
      const id = astNameId(table, receiver, ctx);
      if (id < 0) return false;
      if (ctx.arrayVars[id] !== 1) return false;
      if (ctx.bufferSizes[id] !== 8) return false;
      return ctx.bufferSigned[id] === 1;
    }
  }
  return false;
}

export function isBooleanOperandSupported(table: AstTable, index: number, ctx: CompilerContext): boolean {
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  const kind = table.kinds[index];
  // Allow numeric expressions and numeric-returning calls through the boolean
  // condition gate; the float comparison lowerer separately validates that
  // every operand has a proven integer or float64 machine representation.
  if (tableTypeof(table, index, ctx) === "number") return true;
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword ||
      kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral) return true;
  if (kind === SyntaxKind.ElementAccessExpression)
    return argvIndex(table, index) !== undefined || isIntegerExpression(table, index, ctx);
  if (kind === SyntaxKind.CallExpression) {
    const callee = table.firstChildren[index];
    if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
    const receiver = table.firstChildren[callee];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    const argument = table.nextSiblings[callee];
    return receiver >= 0 && property >= 0 && astTextEquals(table, property, "startsWith") === true &&
      argvIndex(table, receiver) !== undefined && argument >= 0 &&
      table.kinds[argument] === SyntaxKind.StringLiteral && table.nextSiblings[argument] === -1;
  }
  if (kind === SyntaxKind.Identifier) {
    const id = astNameId(table, index, ctx);
    return astTextEquals(table, index, "undefined") ||
      constantNumber(table, index, ctx) !== undefined ||
      id >= 0 && (readNameLocation(id, ctx) !== undefined || readNameId(id, ctx) !== undefined);
  }
  if (kind === SyntaxKind.PropertyAccessExpression)
    return constantNumber(table, index, ctx) !== undefined || isIntegerExpression(table, index, ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression &&
      (table.operatorKinds[index] === SyntaxKind.PlusToken ||
       table.operatorKinds[index] === SyntaxKind.MinusToken))
    return isBooleanOperandSupported(table, table.firstChildren[index], ctx);
  return false;
}


function isDecimalNumericPropertyKey(table: AstTable, index: number): boolean {
  const start = table.starts[index];
  const end = table.ends[index];
  if (start < 0 || end <= start) return false;
  for (let offset = start; offset < end; offset++) {
    const byte = table.source[offset];
    if (byte < 0x30 || byte > 0x39) return false;
  }
  return numericLiteralIsSafeInteger(table, index);
}

function staticInPropertyKey(table: AstTable, index: number, ctx: CompilerContext, depth = 0): boolean {
  if (index < 0 || depth > 32) return false;
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  const kind = table.kinds[index];
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword ||
      kind === SyntaxKind.NullKeyword) return true;
  if (kind === SyntaxKind.NumericLiteral) return isDecimalNumericPropertyKey(table, index);
  if (kind === SyntaxKind.Identifier)
    return astTextEquals(table, index, "undefined") ||
      astTextEquals(table, index, "NaN") ||
      astTextEquals(table, index, "Infinity");
  if (kind === SyntaxKind.BinaryExpression)
    return evalSourceString(table, index, ctx) !== undefined;
  return false;
}

export function isBooleanConditionSupported(table: AstTable, index: number, ctx: CompilerContext): boolean {
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  if (table.kinds[index] !== SyntaxKind.BinaryExpression) return isBooleanOperandSupported(table, index, ctx);
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = table.operatorKinds[index];
  if (operator === SyntaxKind.AmpersandAmpersandToken ||
      operator === SyntaxKind.BarBarToken)
    return isBooleanConditionSupported(table, left, ctx) &&
      isBooleanConditionSupported(table, right, ctx);
  if (operator === SyntaxKind.InKeyword) {
    const staticKey = staticInPropertyKey(table, left, ctx);
    let object = right;
    while (object >= 0 && (
      table.kinds[object] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[object] === SyntaxKind.AsExpression ||
      table.kinds[object] === SyntaxKind.NonNullExpression ||
      table.kinds[object] === SyntaxKind.SatisfiesExpression
    )) object = table.firstChildren[object];
    const objectKind = object < 0 ? -1 : table.kinds[object];
    return staticKey && (objectKind === SyntaxKind.ObjectLiteralExpression ||
      objectKind === SyntaxKind.Identifier);
  }
  if (operator === SyntaxKind.EqualsEqualsToken ||
      operator === SyntaxKind.EqualsEqualsEqualsToken ||
      operator === SyntaxKind.ExclamationEqualsToken ||
      operator === SyntaxKind.ExclamationEqualsEqualsToken ||
      operator === SyntaxKind.LessThanToken || operator === SyntaxKind.LessThanEqualsToken ||
      operator === SyntaxKind.GreaterThanToken || operator === SyntaxKind.GreaterThanEqualsToken)
    return isBooleanOperandSupported(table, left, ctx) &&
      isBooleanOperandSupported(table, right, ctx);
  return false;
}
