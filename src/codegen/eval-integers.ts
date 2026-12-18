import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { numericLiteralIsSafeInteger, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";
import { constantNumber } from "./eval-constants";
import { evalSourceString } from "./tables";
import { objectValueLayout } from "./eval-object-layout";
import { objectPropertySlotById, PROP_NUMBER } from "./tables";
import { funcIndexById, functionReturnType } from "./functions";

export function isTypeScriptIntegerExpression(
  expression: ts.Expression, ctx: CompilerContext, depth = 0,
): boolean {
  if (depth > 64) return false;
  if (expression.kind === SyntaxKind.ParenthesizedExpression)
    return isTypeScriptIntegerExpression((expression as ts.ParenthesizedExpression).expression, ctx, depth + 1);
  if (expression.kind === SyntaxKind.NumericLiteral)
    return Number.isSafeInteger(Number((expression as ts.NumericLiteral).text.replace(/_/g, "")));
  if (expression.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(expression as ts.Identifier), ctx);
    return id >= 0 && ctx.integerVars[id] === 1;
  }
  if (expression.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expression as ts.PrefixUnaryExpression;
    return (unary.operator === SyntaxKind.PlusToken ||
      unary.operator === SyntaxKind.MinusToken ||
      unary.operator === SyntaxKind.TildeToken) &&
      isTypeScriptIntegerExpression(unary.operand, ctx, depth + 1);
  }
  if (expression.kind === SyntaxKind.BinaryExpression) {
    const binary = expression as ts.BinaryExpression;
    const integerOperators = [
      SyntaxKind.PlusToken, SyntaxKind.MinusToken, SyntaxKind.AsteriskToken,
      SyntaxKind.PercentToken, SyntaxKind.AmpersandToken, SyntaxKind.BarToken,
      SyntaxKind.CaretToken, SyntaxKind.LessThanLessThanToken,
      SyntaxKind.GreaterThanGreaterThanToken, SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
    ];
    return integerOperators.includes(binary.operatorToken.kind) &&
      isTypeScriptIntegerExpression(binary.left, ctx, depth + 1) &&
      isTypeScriptIntegerExpression(binary.right, ctx, depth + 1);
  }
  return false;
}

function integerPrefixExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const operator = table.operatorKinds[index];
  return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
    operator === SyntaxKind.TildeToken) &&
    isIntegerExpression(table, table.firstChildren[index], ctx);
}

function integerBinaryExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = table.operatorKinds[index];
  if (left < 0 || right < 0 || !isIntegerExpression(table, left, ctx)) return false;
  const shift = operator === SyntaxKind.LessThanLessThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken;
  if (shift) {
    // JavaScript ToUint32 coercion makes finite fractional, boolean, nullish,
    // and static string counts valid; the shift result is still an Int32/Uint32.
    const kind = table.kinds[right];
    if (kind === SyntaxKind.NumericLiteral)
      return Number.isFinite(numericLiteralValue(table, right));
    if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword ||
        kind === SyntaxKind.NullKeyword) return true;
    if (kind === SyntaxKind.Identifier &&
        (astTextEquals(table, right, "undefined") || astTextEquals(table, right, "NaN") ||
         astTextEquals(table, right, "Infinity"))) return true;
    return evalSourceString(table, right, ctx) !== undefined ||
      constantNumber(table, right, ctx) !== undefined ||
      isIntegerExpression(table, right, ctx);
  }
  return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
    operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.PercentToken ||
    operator === SyntaxKind.AmpersandToken || operator === SyntaxKind.BarToken ||
    operator === SyntaxKind.CaretToken) && isIntegerExpression(table, right, ctx);
}

function integerPropertyExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const receiver = table.firstChildren[index];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (property === -1) return false;
  // A property named length is numeric; expression lowering still decides
  // whether the particular receiver can be read.
  if (astTextEquals(table, property, "length") === true) return true;

  // Object slots retain their scalar representation after runtime writes.
  // PROP_FLOAT remains separate, so a PROP_NUMBER slot is still integer-safe
  // even after its compile-time literal value has been invalidated.
  const layout = objectValueLayout(table, receiver, ctx);
  if (layout < 0) return false;
  const propertyId = astNameId(table, property, ctx);
  const slot = objectPropertySlotById(layout, propertyId, ctx);
  return slot >= 0 && ctx.objectPropValueTypes[slot] === PROP_NUMBER;
}

function integerElementExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const object = table.firstChildren[index];
  if (object < 0 || table.kinds[object] !== SyntaxKind.Identifier) return false;
  const id = astNameId(table, object, ctx);
  if (id < 0) return false;
  if (ctx.arrayVars[id] === 1) return ctx.integerArrayVars[id] === 1;
  // Typed-array and byte-buffer elements are integer values. Runtime string
  // arrays are handled by the arrayVars branch above.
  return (ctx.bufferSizes[id] ?? 0) > 0 && ctx.runtimeStringVars[id] !== 1;
}

function integerReturnBinaryOperator(operator: number): boolean {
  return operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
    operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.PercentToken ||
    operator === SyntaxKind.AmpersandToken || operator === SyntaxKind.BarToken ||
    operator === SyntaxKind.CaretToken || operator === SyntaxKind.LessThanLessThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken;
}

function integerFunctionReturnExpression(
  table: AstTable, index: number, parameters: number[], ctx: CompilerContext, depth = 0,
): boolean {
  if (index < 0 || depth > 64) return false;
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression)
    node = table.firstChildren[node];
  if (node < 0) return false;

  const kind = table.kinds[node];
  if (kind === SyntaxKind.NumericLiteral) return numericLiteralIsSafeInteger(table, node);
  if (kind === SyntaxKind.Identifier) {
    const nameId = astNameId(table, node, ctx);
    for (let parameter = 0; parameter < parameters.length; parameter++)
      if (parameters[parameter] === nameId) return true;
    const constant = constantNumber(table, node, ctx);
    return constant !== undefined && Number.isSafeInteger(constant);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[node];
    return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
      operator === SyntaxKind.TildeToken) &&
      integerFunctionReturnExpression(table, table.firstChildren[node], parameters, ctx, depth + 1);
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const operator = table.operatorKinds[node];
    return (operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) &&
      integerFunctionReturnExpression(table, table.firstChildren[node], parameters, ctx, depth + 1);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[node];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    return integerReturnBinaryOperator(table.operatorKinds[node]) &&
      integerFunctionReturnExpression(table, left, parameters, ctx, depth + 1) &&
      integerFunctionReturnExpression(table, right, parameters, ctx, depth + 1);
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[node];
    const whenTrue = condition < 0 ? -1 : table.nextSiblings[condition];
    const whenFalse = whenTrue < 0 ? -1 : table.nextSiblings[whenTrue];
    return integerFunctionReturnExpression(table, whenTrue, parameters, ctx, depth + 1) &&
      integerFunctionReturnExpression(table, whenFalse, parameters, ctx, depth + 1);
  }
  if (kind === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[node];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    return property >= 0 && astTextEquals(table, property, "length");
  }
  return false;
}

function integerCallExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[index];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
  const functionIndex = funcIndexById(astNameId(table, callee, ctx), ctx);
  if (functionIndex < 0) return false;
  const source = ctx.funcSources[functionIndex] as AstTable | undefined;
  const declaration = ctx.funcStmts[functionIndex];
  if (!source?.kinds || declaration < 0 ||
      functionReturnType(source, declaration) !== "number") return false;

  const parameters: number[] = [];
  const parameterStart = ctx.funcParamStarts[functionIndex];
  const parameterCount = ctx.funcParamCounts[functionIndex];
  for (let parameter = 0; parameter < parameterCount; parameter++)
    parameters[parameters.length] = ctx.funcParamNames[parameterStart + parameter];

  let argument = table.nextSiblings[callee];
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    if (argument < 0 || !isIntegerExpression(table, argument, ctx)) return false;
    argument = table.nextSiblings[argument];
  }
  if (argument !== -1) return false;

  let body = source.firstChildren[declaration];
  while (body !== -1 && source.kinds[body] !== SyntaxKind.Block)
    body = source.nextSiblings[body];
  if (body < 0) return false;

  const pending = [body];
  let hasReturn = false;
  while (pending.length > 0) {
    const node = pending.pop()!;
    const kind = source.kinds[node];
    if (node !== body && (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction)) continue;
    if (kind === SyntaxKind.ReturnStatement) {
      const value = source.firstChildren[node];
      if (value < 0 || !integerFunctionReturnExpression(source, value, parameters, ctx)) return false;
      hasReturn = true;
      continue;
    }
    // Values thrown on exceptional paths do not contribute to the function's
    // numeric return representation. Only normal return expressions matter.
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child])
      pending.push(child);
  }
  return hasReturn;
}

export function isIntegerExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  return integerKindExpression(table, index, ctx) ||
    integerConstantExpression(table, index, ctx);
}

function integerConstantExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  if (table.kinds[index] === SyntaxKind.NumericLiteral)
    return numericLiteralIsSafeInteger(table, index);
  const constant = constantNumber(table, index, ctx);
  return constant !== undefined && Number.isSafeInteger(constant);
}

function integerKindExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  switch (table.kinds[index]) {
    case SyntaxKind.Identifier:
      return integerIdentifierExpression(table, index, ctx);
    case SyntaxKind.ParenthesizedExpression:
      return isIntegerExpression(table, table.firstChildren[index], ctx);
    case SyntaxKind.PrefixUnaryExpression:
      return integerPrefixExpression(table, index, ctx);
    case SyntaxKind.BinaryExpression:
      return integerBinaryExpression(table, index, ctx);
    case SyntaxKind.PropertyAccessExpression:
      return integerPropertyExpression(table, index, ctx);
    case SyntaxKind.ElementAccessExpression:
      return integerElementExpression(table, index, ctx);
    case SyntaxKind.CallExpression:
      return integerCallExpression(table, index, ctx);
    default:
      return false;
  }
}

function integerIdentifierExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const id = astNameId(table, index, ctx);
  if (id < 0) return false;
  if (ctx.integerVars[id] === 1) return true;
  if (ctx.activeFunction < 0 || ctx.floatVars[id] === 1 ||
      ctx.runtimeStringVars[id] === 1 || ctx.arrayVars[id] === 1 ||
      (ctx.bufferSizes[id] ?? 0) > 0 || (ctx.objectLayouts[id] ?? -1) >= 0)
    return false;

  // Unannotated function parameters use the native integer ABI unless call-site
  // analysis has established an object layout or another runtime representation.
  const start = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
  const count = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
  for (let parameter = 0; parameter < count; parameter++) {
    if (ctx.funcParamNames[start + parameter] !== id) continue;
    const layoutState = ctx.funcParamLayoutStates[start + parameter] ?? 0;
    return layoutState === 0;
  }
  return false;
}

export function setIntegerVariable(ctx: CompilerContext, nameId: number, isInteger: boolean | undefined): void {
  if (nameId >= ctx.integerVars.length) {
    let nextLength = ctx.integerVars.length * 2;
    if (nextLength < 16) nextLength = 16;
    if (nextLength < nameId + 1) nextLength = nameId + 1;
    const next = new Uint8Array(nextLength);
    next.set(ctx.integerVars);
    ctx.integerVars = next;
  }
  ctx.integerVars[nameId] = isInteger ? 1 : 0;
}
