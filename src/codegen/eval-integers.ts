import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { AST_FLAG_CONST, numericLiteralIsSafeInteger, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";
import { constantNumber } from "./eval-constants";
import { evalSourceString } from "./tables";
import { objectValueLayout } from "./eval-object-layout";
import { objectPropertySlotById, PROP_NUMBER } from "./tables";
import { funcIndexById, functionReturnType } from "./functions";
import { contextSequenceElementSize } from "./context-sequences";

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
    return integerReturnBinaryOperator(binary.operatorToken.kind) &&
      isTypeScriptIntegerExpression(binary.left, ctx, depth + 1) &&
      isTypeScriptIntegerExpression(binary.right, ctx, depth + 1);
  }
  return false;
}

function integerPrefixExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const operator = table.operatorKinds[index];
  if (operator !== SyntaxKind.PlusToken &&
      operator !== SyntaxKind.MinusToken &&
      operator !== SyntaxKind.TildeToken) return false;
  return isIntegerExpression(table, table.firstChildren[index], ctx);
}

function integerBinaryExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = table.operatorKinds[index];
  if (left < 0 || right < 0 || !isIntegerExpression(table, left, ctx)) return false;
  let shift = false;
  if (operator === SyntaxKind.LessThanLessThanToken) shift = true;
  if (operator === SyntaxKind.GreaterThanGreaterThanToken) shift = true;
  if (operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) shift = true;
  if (shift) {
    // JavaScript ToUint32 coercion makes finite fractional, boolean, nullish,
    // and static string counts valid; the shift result is still an Int32/Uint32.
    const kind = table.kinds[right];
    if (kind === SyntaxKind.NumericLiteral) {
      const value = numericLiteralValue(table, right);
      if (value !== value) return false;
      if (value === Infinity) return false;
      if (value === -Infinity) return false;
      return true;
    }
    if (kind === SyntaxKind.TrueKeyword) return true;
    if (kind === SyntaxKind.FalseKeyword) return true;
    if (kind === SyntaxKind.NullKeyword) return true;
    if (kind === SyntaxKind.Identifier) {
      if (astTextEquals(table, right, "undefined")) return true;
      if (astTextEquals(table, right, "NaN")) return true;
      if (astTextEquals(table, right, "Infinity")) return true;
    }
    const stringValue = evalSourceString(table, right, ctx);
    if (stringValue !== undefined) return true;
    const numericValue = constantNumber(table, right, ctx);
    if (numericValue !== undefined) return true;
    return isIntegerExpression(table, right, ctx);
  }
  if (operator === SyntaxKind.PlusToken) return isIntegerExpression(table, right, ctx);
  if (operator === SyntaxKind.MinusToken) return isIntegerExpression(table, right, ctx);
  if (operator === SyntaxKind.AsteriskToken) return isIntegerExpression(table, right, ctx);
  if (operator === SyntaxKind.PercentToken) return isIntegerExpression(table, right, ctx);
  if (operator === SyntaxKind.AmpersandToken) return isIntegerExpression(table, right, ctx);
  if (operator === SyntaxKind.BarToken) return isIntegerExpression(table, right, ctx);
  if (operator === SyntaxKind.CaretToken) return isIntegerExpression(table, right, ctx);
  return false;
}

function integerPropertyExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const receiver = table.firstChildren[index];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (property === -1) return false;
  const constant = constantNumber(table, index, ctx);
  if (constant !== undefined) return Number.isSafeInteger(constant);
  // A property named length is numeric; expression lowering still decides
  // whether the particular receiver can be read.
  if (astTextEquals(table, property, "length") === true) return true;

  // activeFunction is a numeric CompilerContext scalar. Recognize only a
  // context parameter so unrelated objects with the same property name are
  // not treated as machine integers.
  if (table.kinds[receiver] === SyntaxKind.Identifier &&
      (astTextEquals(table, receiver, "ctx") || astTextEquals(table, receiver, "context")) &&
      astTextEquals(table, property, "activeFunction") &&
      isActiveFunctionParameter(table, receiver, ctx)) return true;

  // Object slots retain their scalar representation after runtime writes.
  // PROP_FLOAT remains separate, so a PROP_NUMBER slot is still integer-safe
  // even after its compile-time literal value has been invalidated.
  const layout = objectValueLayout(table, receiver, ctx);
  if (layout < 0) return false;
  const propertyId = astNameId(table, property, ctx);
  const slot = objectPropertySlotById(layout, propertyId, ctx);
  return slot >= 0 && ctx.objectPropValueTypes[slot] === PROP_NUMBER;
}


function isActiveFunctionParameter(table: AstTable, node: number, ctx: CompilerContext): boolean {
  if (ctx.activeFunction < 0 || node < 0 || table.kinds[node] !== SyntaxKind.Identifier) return false;
  const nameId = astNameId(table, node, ctx);
  if (nameId < 0) return false;
  let start = ctx.funcParamStarts[ctx.activeFunction];
  if (start === undefined) start = 0;
  let count = ctx.funcParamCounts[ctx.activeFunction];
  if (count === undefined) count = 0;
  for (let parameter = 0; parameter < count; parameter++) {
    const parameterName = ctx.funcParamNames[start + parameter];
    if (parameterName === nameId) return true;
  }
  return false;
}

function isAstTableValue(table: AstTable, node: number, ctx: CompilerContext): boolean {
  while (node >= 0 && table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];
  if (node < 0) return false;
  if (table.kinds[node] === SyntaxKind.Identifier) {
    if (!isActiveFunctionParameter(table, node, ctx)) return false;
    if (astTextEquals(table, node, "table")) return true;
    if (astTextEquals(table, node, "ast")) return true;
    if (astTextEquals(table, node, "source")) return true;
    return astTextEquals(table, node, "entry");
  }
    // Recognize that typed path as well as direct AstTable parameters.
  if (table.kinds[node] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[node];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    if (property < 0 || !astTextEquals(table, property, "table")) return false;
    if (receiver < 0 || table.kinds[receiver] !== SyntaxKind.Identifier) return false;
    if (!astTextEquals(table, receiver, "scope")) return false;
    return isActiveFunctionParameter(table, receiver, ctx);
  }
  return false;
}

function isAstTableIntegerArrayElement(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const object = table.firstChildren[index];
  if (object < 0 || table.kinds[object] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[object];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 || !isAstTableValue(table, receiver, ctx)) return false;

  if (astTextEquals(table, property, "kinds")) return true;
  if (astTextEquals(table, property, "firstChildren")) return true;
  if (astTextEquals(table, property, "nextSiblings")) return true;
  if (astTextEquals(table, property, "starts")) return true;
  if (astTextEquals(table, property, "operatorKinds")) return true;
  if (astTextEquals(table, property, "nameIds")) return true;
  if (astTextEquals(table, property, "literalStarts")) return true;
  if (astTextEquals(table, property, "literalLengths")) return true;
  if (astTextEquals(table, property, "literalValid")) return true;
  if (astTextEquals(table, property, "parameterInitializers")) return true;
  if (astTextEquals(table, property, "parameterTypes")) return true;
  if (astTextEquals(table, property, "returnTypes")) return true;
  if (astTextEquals(table, property, "flags")) return true;
  if (astTextEquals(table, property, "tails")) return true;
  if (astTextEquals(table, property, "owners")) return true;
  return astTextEquals(table, property, "ends");
}

function integerElementExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const object = table.firstChildren[index];
  if (object < 0) return false;
  if (table.kinds[object] === SyntaxKind.PropertyAccessExpression) {
    // Compiler-owned sequence slots are numeric: bytes for Bytes buffers and
    // machine words for context vectors such as patchOffsets and patchIndexes.
    if (isAstTableIntegerArrayElement(table, index, ctx)) return true;
    if (contextSequenceElementSize(table, object, ctx) !== undefined) return true;
    const receiver = table.firstChildren[object];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (property !== -1 && astTextEquals(table, property, "buffer") &&
        contextSequenceElementSize(table, receiver, ctx) !== undefined) return true;
    return false;
  }
  if (table.kinds[object] !== SyntaxKind.Identifier) return false;
  const id = astNameId(table, object, ctx);
  if (id < 0) return false;
  if (ctx.arrayVars[id] === 1) return ctx.integerArrayVars[id] === 1;
  // Typed-array and byte-buffer elements are integer values. Runtime string
  // arrays are handled by the arrayVars branch above.
  const bufferSize = ctx.bufferSizes[id];
  if (bufferSize === undefined || bufferSize <= 0) return false;
  return ctx.runtimeStringVars[id] !== 1;
}

const MAX_INTEGER_ANALYSIS_DEPTH = 64;

function integerReturnBinaryOperator(operator: number): boolean {
  return operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
    operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.PercentToken ||
    operator === SyntaxKind.AmpersandToken || operator === SyntaxKind.BarToken ||
    operator === SyntaxKind.CaretToken || operator === SyntaxKind.LessThanLessThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken;
}

function integerAssignmentOperator(operator: number): boolean {
  return operator === SyntaxKind.EqualsToken || operator === SyntaxKind.PlusEqualsToken ||
    operator === SyntaxKind.MinusEqualsToken || operator === SyntaxKind.AsteriskEqualsToken ||
    operator === SyntaxKind.AsteriskAsteriskEqualsToken || operator === SyntaxKind.SlashEqualsToken ||
    operator === SyntaxKind.PercentEqualsToken || operator === SyntaxKind.LessThanLessThanEqualsToken ||
    operator === SyntaxKind.GreaterThanGreaterThanEqualsToken ||
    operator === SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken ||
    operator === SyntaxKind.AmpersandEqualsToken || operator === SyntaxKind.BarEqualsToken ||
    operator === SyntaxKind.CaretEqualsToken ||
    operator === SyntaxKind.AmpersandAmpersandEqualsToken ||
    operator === SyntaxKind.BarBarEqualsToken || operator === SyntaxKind.QuestionQuestionEqualsToken;
}

function isIdentifierNode(table: AstTable, node: number, nameId: number, ctx: CompilerContext): boolean {
  return node >= 0 && table.kinds[node] === SyntaxKind.Identifier &&
    astNameId(table, node, ctx) === nameId;
}

function integerFunctionBindingMutated(
  table: AstTable, body: number, nameId: number, ctx: CompilerContext,
): boolean {
  const pending = [body];
  while (pending.length > 0) {
    const node = pending.pop()!;
    const kind = table.kinds[node];
    if (kind === SyntaxKind.BinaryExpression && integerAssignmentOperator(table.operatorKinds[node]) &&
        isIdentifierNode(table, table.firstChildren[node], nameId, ctx)) return true;
    if ((kind === SyntaxKind.PrefixUnaryExpression || kind === SyntaxKind.PostfixUnaryExpression) &&
        (table.operatorKinds[node] === SyntaxKind.PlusPlusToken ||
         table.operatorKinds[node] === SyntaxKind.MinusMinusToken) &&
        isIdentifierNode(table, table.firstChildren[node], nameId, ctx)) return true;
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      pending.push(child);
  }
  return false;
}

// Returns -1 when no local binding exists and -2 when the binding is
// ambiguous, uninitialized, or mutable. Only a single immutable initializer
// can be used to prove a local numeric return value.
function integerFunctionLocalInitializer(
  table: AstTable, body: number, nameId: number, ctx: CompilerContext,
): number {
  const pending = [body];
  let initializer = -1;
  let declaration = -1;
  while (pending.length > 0) {
    const node = pending.pop()!;
    const kind = table.kinds[node];
    if (node !== body &&
        (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction)) continue;
    if (kind === SyntaxKind.VariableDeclaration) {
      const name = table.firstChildren[node];
      if (isIdentifierNode(table, name, nameId, ctx)) {
        if (declaration !== -1) return -2;
        declaration = node;
        initializer = table.nextSiblings[name];
        if (initializer < 0) return -2;
      }
    }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      pending.push(child);
  }
  if (initializer >= 0) {
    const statement = table.owners[declaration];
    if (statement < 0 || (table.flags[statement] & AST_FLAG_CONST) === 0 ||
        integerFunctionBindingMutated(table, body, nameId, ctx)) return -2;
  }
  return initializer;
}

function integerFunctionIndexById(nameId: number, ctx: CompilerContext): number {
  return nameId < 0 ? -1 : funcIndexById(nameId, ctx);
}

function integerFunctionReturns(
  functionIndex: number, argumentValues: number[], callerTable: AstTable,
  callerFunctionIndex: number, callerBody: number, ctx: CompilerContext,
  functionStack: number[], depth: number,
): boolean {
  if (depth > MAX_INTEGER_ANALYSIS_DEPTH) return false;

  const source = ctx.funcSources[functionIndex] as AstTable | undefined;
  const declaration = ctx.funcStmts[functionIndex];
  if (source === undefined || declaration < 0 ||
      functionReturnType(source, declaration) !== "number") return false;
  const parameterCount = ctx.funcParamCounts[functionIndex];
  if (argumentValues.length !== parameterCount) return false;

  for (let argument = 0; argument < argumentValues.length; argument++) {
    const value = argumentValues[argument];
    const valid = callerFunctionIndex < 0
      ? isIntegerExpression(callerTable, value, ctx)
      : integerFunctionReturnExpression(
          callerTable, callerFunctionIndex, callerBody, value, ctx, functionStack, depth + 1,
        );
    if (!valid) return false;
  }

  // A recursive call is integer-valued once its argumentNodes are proven integer;
  // every normal return path of the function is being checked by the outer pass.
  for (let stackIndex = 0; stackIndex < functionStack.length; stackIndex++)
    if (functionStack[stackIndex] === functionIndex) return true;

  let body = source.firstChildren[declaration];
  while (body !== -1 && source.kinds[body] !== SyntaxKind.Block)
    body = source.nextSiblings[body];
  if (body < 0) return false;

  const nextStack: number[] = [];
  for (let stackIndex = 0; stackIndex < functionStack.length; stackIndex++)
    nextStack[nextStack.length] = functionStack[stackIndex];
  nextStack[nextStack.length] = functionIndex;

  const pending = [body];
  let hasReturn = false;
  while (pending.length > 0) {
    const node = pending.pop()!;
    const kind = source.kinds[node];
    if (node !== body && (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction)) continue;
    if (kind === SyntaxKind.ReturnStatement) {
      const value = source.firstChildren[node];
      if (value < 0 || !integerFunctionReturnExpression(
          source, functionIndex, body, value, ctx, nextStack, depth + 1,
        ))
        return false;
      hasReturn = true;
      continue;
    }
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child])
      pending.push(child);
  }
  return hasReturn;
}

function integerFunctionReturnExpression(
  table: AstTable, functionIndex: number, body: number, index: number, ctx: CompilerContext,
  functionStack: number[], depth: number,
): boolean {
  if (index < 0 || depth > MAX_INTEGER_ANALYSIS_DEPTH) return false;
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
    const initializer = integerFunctionLocalInitializer(table, body, nameId, ctx);
    if (initializer === -2) return false;
    if (initializer >= 0)
      return integerFunctionReturnExpression(
        table, functionIndex, body, initializer, ctx, functionStack, depth + 1,
      );
    const parameterStart = ctx.funcParamStarts[functionIndex] ?? 0;
    const parameterCount = ctx.funcParamCounts[functionIndex] ?? 0;
    for (let parameter = 0; parameter < parameterCount; parameter++)
      if (ctx.funcParamNames[parameterStart + parameter] === nameId)
        return !integerFunctionBindingMutated(table, body, nameId, ctx);
    const constant = constantNumber(table, node, ctx);
    return constant !== undefined && Number.isSafeInteger(constant);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[node];
    return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
      operator === SyntaxKind.TildeToken) &&
      integerFunctionReturnExpression(
        table, functionIndex, body, table.firstChildren[node], ctx, functionStack, depth + 1,
      );
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const operator = table.operatorKinds[node];
    return (operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) &&
      integerFunctionReturnExpression(
        table, functionIndex, body, table.firstChildren[node], ctx, functionStack, depth + 1,
      );
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[node];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    return integerReturnBinaryOperator(table.operatorKinds[node]) &&
      integerFunctionReturnExpression(
        table, functionIndex, body, left, ctx, functionStack, depth + 1,
      ) &&
      integerFunctionReturnExpression(
        table, functionIndex, body, right, ctx, functionStack, depth + 1,
      );
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[node];
    const whenTrue = condition < 0 ? -1 : table.nextSiblings[condition];
    const whenFalse = whenTrue < 0 ? -1 : table.nextSiblings[whenTrue];
    return integerFunctionReturnExpression(
      table, functionIndex, body, whenTrue, ctx, functionStack, depth + 1,
    ) &&
      integerFunctionReturnExpression(
        table, functionIndex, body, whenFalse, ctx, functionStack, depth + 1,
      );
  }
  if (kind === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[node];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    return property >= 0 && astTextEquals(table, property, "length");
  }
  if (kind === SyntaxKind.CallExpression) {
    const callee = table.firstChildren[node];
    if (callee < 0 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
    const target = integerFunctionIndexById(astNameId(table, callee, ctx), ctx);
    if (target < 0) return false;
    const argumentNodes: number[] = [];
    for (let argument = table.nextSiblings[callee]; argument !== -1;
         argument = table.nextSiblings[argument])
      argumentNodes[argumentNodes.length] = argument;
    return integerFunctionReturns(
      target, argumentNodes, table, functionIndex, body, ctx, functionStack, depth + 1,
    );
  }
  return false;
}

function integerCallExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[index];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
  const functionIndex = integerFunctionIndexById(astNameId(table, callee, ctx), ctx);
  if (functionIndex < 0) return false;
  const argumentNodes: number[] = [];
  for (let argument = table.nextSiblings[callee]; argument !== -1;
       argument = table.nextSiblings[argument])
    argumentNodes[argumentNodes.length] = argument;
  return integerFunctionReturns(functionIndex, argumentNodes, table, -1, -1, ctx, [], 0);
}

export function isIntegerExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  if (integerKindExpression(table, index, ctx)) return true;
  return integerConstantExpression(table, index, ctx);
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
  let start = ctx.funcParamStarts[ctx.activeFunction];
  if (start === undefined) start = 0;
  let count = ctx.funcParamCounts[ctx.activeFunction];
  if (count === undefined) count = 0;
  for (let parameter = 0; parameter < count; parameter++) {
    const parameterName = ctx.funcParamNames[start + parameter];
    if (parameterName !== id) continue;
    const layoutState = ctx.funcParamLayoutStates[start + parameter];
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
