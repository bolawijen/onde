import { SyntaxKind } from "../parser/syntax";
import { AST_FLAG_OPTIONAL_ACCESS, numericLiteralValue } from "../parser/ast";
import { readIntern, readNameLocation, readNumericConstant, writeIntern } from "../name";
import { readU32 } from "./args";
import type { AstTable } from "../parser/ast";
import { astText, astLiteralText, astNameId, astTextEquals } from "./ast-text";
import type { CompilerContext } from "./context";
import { identifierText } from "../parser/identifier";
import { evalString, objectPropertySlotById, PROP_BOOLEAN, PROP_FLOAT, PROP_NUMBER, PROP_OBJECT, PROP_STRING, PROP_UNDEFINED } from "./tables";
import { objectValueLayout } from "./eval-object-layout";
import { funcIndex, funcIndexById, functionParameterType } from "./functions";
import { staticElementPropertyKey } from "./element-property-key";

function activeFunctionParameter(nameId: number, ctx: CompilerContext): boolean {
  const functionIndex = ctx.activeFunction;
  if (nameId < 0 || functionIndex < 0) return false;
  const start = ctx.funcParamStarts[functionIndex] ?? 0;
  const count = ctx.funcParamCounts[functionIndex] ?? 0;
  for (let index = 0; index < count; index++)
    if (ctx.funcParamNames[start + index] === nameId) return true;
  return false;
}

function declaresFunctionById(table: AstTable, nameId: number, ctx: CompilerContext): boolean {
  if (nameId < 0) return false;
  for (let statement = table.firstChildren[0]; statement !== -1; statement = table.nextSiblings[statement]) {
    if (table.kinds[statement] !== SyntaxKind.FunctionDeclaration) continue;
    const nameNode = table.firstChildren[statement];
    if (nameNode !== -1 && astNameId(table, nameNode, ctx) === nameId) return true;
  }
  return false;
}

function literalNumberValue(table: AstTable, index: number): number | undefined {
  let node = index;
  let sign = 1;
  let unaryPlus = false;
  while (true) {
    while (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
        table.kinds[node] === SyntaxKind.AsExpression ||
        table.kinds[node] === SyntaxKind.NonNullExpression ||
        table.kinds[node] === SyntaxKind.SatisfiesExpression)
      node = table.firstChildren[node];
    if (table.kinds[node] !== SyntaxKind.PrefixUnaryExpression) break;
    const operator = table.operatorKinds[node];
    if (operator !== SyntaxKind.PlusToken && operator !== SyntaxKind.MinusToken) return undefined;
    if (operator === SyntaxKind.MinusToken) sign = -sign;
    else unaryPlus = true;
    node = table.firstChildren[node];
  }
  const kind = table.kinds[node];
  if (kind === SyntaxKind.NumericLiteral) return sign * numericLiteralValue(table, node);
  if (kind === SyntaxKind.BigIntLiteral && !unaryPlus) {
    const value = numericLiteralValue(table, node);
    return Number.isSafeInteger(value) ? sign * value : undefined;
  }
  return undefined;
}

export function literalNullish(table: AstTable, index: number, ctx: CompilerContext): boolean | undefined {
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression)
    node = table.firstChildren[node];
  if (table.kinds[node] === SyntaxKind.NullKeyword ||
      table.kinds[node] === SyntaxKind.VoidExpression) return true;
  const kind = table.kinds[node];
  if (kind === SyntaxKind.StringLiteral ||
      kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.NumericLiteral ||
      kind === SyntaxKind.BigIntLiteral ||
      kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword ||
      kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression ||
      kind === SyntaxKind.FunctionExpression ||
      kind === SyntaxKind.ArrowFunction) return false;
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[node];
    const whenTrue = table.nextSiblings[condition];
    const whenFalse = table.nextSiblings[whenTrue];
    const conditionTruthiness = literalTruthiness(table, condition, ctx);
    if (conditionTruthiness === true) return literalNullish(table, whenTrue, ctx);
    if (conditionTruthiness === false) return literalNullish(table, whenFalse, ctx);
    const trueNullish = literalNullish(table, whenTrue, ctx);
    const falseNullish = literalNullish(table, whenFalse, ctx);
    if (trueNullish !== undefined && trueNullish === falseNullish)
      return trueNullish;
    // Both branches being truthy proves the conditional can never yield nullish.
    if (literalTruthiness(table, whenTrue, ctx) === true &&
        literalTruthiness(table, whenFalse, ctx) === true) return false;
    return undefined;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = table.operatorKinds[node];
    const left = table.firstChildren[node];
    const right = table.nextSiblings[left];
    if (operator === SyntaxKind.QuestionQuestionToken) {
      const leftNullish = literalNullish(table, left, ctx);
      if (leftNullish === true) return literalNullish(table, right, ctx);
      if (leftNullish === false) return false;
      // A truthy value cannot be nullish, even when its exact value is unknown.
      if (literalTruthiness(table, left, ctx) === true) return false;
      // If the fallback is always non-nullish, either branch is non-nullish.
      if (literalNullish(table, right, ctx) === false) return false;
    }
    if (operator === SyntaxKind.AmpersandAmpersandToken ||
        operator === SyntaxKind.BarBarToken) {
      const leftTruthiness = literalTruthiness(table, left, ctx);
      if (operator === SyntaxKind.AmpersandAmpersandToken) {
        if (leftTruthiness === true) return literalNullish(table, right, ctx);
        if (leftTruthiness === false) return literalNullish(table, left, ctx);
      } else {
        if (leftTruthiness === true) return literalNullish(table, left, ctx);
        if (leftTruthiness === false) return literalNullish(table, right, ctx);
        // A truthy left operand is non-nullish; otherwise the fallback wins.
        if (literalNullish(table, right, ctx) === false) return false;
      }
    }
    // Truthiness is a stronger guarantee than a known non-nullish operand:
    // every expression that is definitely truthy is necessarily non-nullish.
    if (literalTruthiness(table, node, ctx) === true) return false;
  }
  return undefined;
}

function isFunctionOrClassNode(node: any): boolean {
  const kind = node.kind;
  return kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.FunctionExpression ||
    kind === SyntaxKind.ArrowFunction || kind === SyntaxKind.MethodDeclaration ||
    kind === SyntaxKind.Constructor || kind === SyntaxKind.GetAccessor ||
    kind === SyntaxKind.SetAccessor || kind === SyntaxKind.MethodSignature ||
    kind === SyntaxKind.CallSignature || kind === SyntaxKind.ConstructSignature ||
    kind === SyntaxKind.IndexSignature || kind === SyntaxKind.ClassDeclaration ||
    kind === SyntaxKind.ClassExpression;
}

function visitStructuralChildren(node: any, visit: (child: any) => void): void {
  const record = node as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key === "parent" || key === "symbol" || key === "locals" ||
        key === "flowNode" || key === "emitNode" || key === "original" ||
        key === "jsDocCache") continue;
    const value = record[key];
    if (value === null || typeof value !== "object") continue;
    const child = value as { kind?: unknown; length?: unknown; [key: string]: unknown };
    if (typeof child.kind === "number") {
      visit(child);
      continue;
    }
    if (typeof child.length !== "number") continue;
    for (let index = 0; index < (child.length as number); index++) {
      const item = child[String(index)];
      if (item !== null && typeof item === "object" &&
          typeof (item as { kind?: unknown }).kind === "number")
        visit(item);
    }
  }
}

function isTransparentExpression(expression: any): boolean {
  return expression.kind === SyntaxKind.ParenthesizedExpression ||
    expression.kind === SyntaxKind.AsExpression ||
    expression.kind === SyntaxKind.TypeAssertionExpression ||
    expression.kind === SyntaxKind.NonNullExpression ||
    expression.kind === SyntaxKind.SatisfiesExpression;
}

type ReturnTruthinessState = { sawReturn: boolean; allTruthy: boolean; allTruthyStrings: boolean };

function scanTruthyStringReturns(
  node: any, root: any, ctx: CompilerContext, state: ReturnTruthinessState,
): void {
  if (node !== root && (isFunctionOrClassNode(node))) return;
  if (node.kind === SyntaxKind.ReturnStatement) {
    state.sawReturn = true;
    if (!node.expression || typeofExpression(node.expression, ctx) !== "string" ||
        staticExpressionTruthiness(node.expression, ctx) !== true)
      state.allTruthyStrings = false;
    return;
  }
  visitStructuralChildren(node, (child) => {
    scanTruthyStringReturns(child, root, ctx, state);
  });
}

function scanTruthyReturns(
  node: any, root: any, ctx: CompilerContext, state: ReturnTruthinessState,
): void {
  if (node !== root && (isFunctionOrClassNode(node))) return;
  if (node.kind === SyntaxKind.ReturnStatement) {
    state.sawReturn = true;
    if (!node.expression || staticExpressionTruthiness(node.expression, ctx) !== true)
      state.allTruthy = false;
    return;
  }
  visitStructuralChildren(node, (child) => {
    scanTruthyReturns(child, root, ctx, state);
  });
}

type TypeofReturnState = { foundReturn: boolean; inferred: string | undefined };

function scanTypeofReturns(node: any, root: any, ctx: CompilerContext, state: TypeofReturnState): boolean {
  if (node !== root && (isFunctionOrClassNode(node))) return false;
  if (node.kind === SyntaxKind.ReturnStatement) {
    state.foundReturn = true;
    const result = node.expression ? typeofExpression(node.expression, ctx) : "undefined";
    if (result === undefined || state.inferred !== undefined && state.inferred !== result) {
      state.inferred = undefined;
      return true;
    }
    state.inferred = result;
    return false;
  }
  let failed = false;
  visitStructuralChildren(node, (child) => {
    if (scanTypeofReturns(child, root, ctx, state)) {
      failed = true;
      return true;
    }
    return undefined;
  });
  if (failed) return true;
  return false;
}

function knownCallReturnsTruthyString(table: AstTable, callIndex: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
  const nameId = astNameId(table, callee, ctx);
  if (nameId < 0) return false;
  const functionIndex = funcIndexById(nameId, ctx);
  const functionSource = functionIndex < 0 ? undefined : ctx.funcSources[functionIndex];
  if (functionSource && functionSource.kind === SyntaxKind.SourceFile) {
    const statement = functionSource.statements[ctx.funcStmts[functionIndex]];
    if (!statement || !statement.kind === SyntaxKind.FunctionDeclaration || !statement.body) return false;
    const state: ReturnTruthinessState = { sawReturn: false, allTruthy: true, allTruthyStrings: true };
    scanTruthyStringReturns(statement.body, statement.body, ctx, state);
    return state.sawReturn && state.allTruthyStrings;
  }
  for (let declaration = table.firstChildren[0]; declaration !== -1; declaration = table.nextSiblings[declaration]) {
    if (table.kinds[declaration] !== SyntaxKind.FunctionDeclaration) continue;
    const name = table.firstChildren[declaration];
    if (name === -1 || astNameId(table, name, ctx) !== nameId) continue;
    let body = name;
    while (body !== -1 && table.kinds[body] !== SyntaxKind.Block) body = table.nextSiblings[body];
    if (body === -1) return false;
    let sawReturn = false;
    const pending = [body];
    while (pending.length) {
      const current = pending.pop()!;
      if (current !== body && table.kinds[current] === SyntaxKind.FunctionDeclaration) continue;
      if (table.kinds[current] === SyntaxKind.ReturnStatement) {
        sawReturn = true;
        const value = table.firstChildren[current];
        if (value === -1 || tableTypeof(table, value, ctx) !== "string" ||
            astLiteralText(table, unwrapTableExpression(table, value)).length === 0) return false;
        continue;
      }
      for (let child = table.firstChildren[current]; child !== -1; child = table.nextSiblings[child]) pending.push(child);
    }
    return sawReturn;
  }
  return false;
}

function unwrapTableExpression(table: AstTable, index: number): number {
  let node = index;
  while (node !== -1 && (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression || table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression)) node = table.firstChildren[node];
  return node;
}

function literalTruthiness(table: AstTable, index: number, ctx: CompilerContext): boolean | undefined {
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression)
    node = table.firstChildren[node];
  const kind = table.kinds[node];
  if (kind === SyntaxKind.TemplateExpression) {
    // Template literals are handled as truthy string values by the source
    // call type classifier, including interpolations whose call result is
    // not statically known.
    return true;
  }
  if (kind === SyntaxKind.TypeOfExpression || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.ArrayLiteralExpression || kind === SyntaxKind.ObjectLiteralExpression ||
      kind === SyntaxKind.NewExpression || kind === SyntaxKind.FunctionExpression ||
      kind === SyntaxKind.ArrowFunction || kind === SyntaxKind.ClassExpression ||
      kind === SyntaxKind.RegularExpressionLiteral) return true;
  if (kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword ||
      kind === SyntaxKind.VoidExpression) return false;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral)
    return astLiteralText(table, node).length > 0;
  if (kind === SyntaxKind.BigIntLiteral)
    return numericLiteralValue(table, node) !== 0;
  if (kind === SyntaxKind.NumericLiteral)
    return numericLiteralValue(table, node) !== 0;
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[node];
    const whenTrue = table.nextSiblings[condition];
    const whenFalse = table.nextSiblings[whenTrue];
    const conditionTruthiness = literalTruthiness(table, condition, ctx);
    if (conditionTruthiness === true) return literalTruthiness(table, whenTrue, ctx);
    if (conditionTruthiness === false) return literalTruthiness(table, whenFalse, ctx);
    const trueTruthiness = literalTruthiness(table, whenTrue, ctx);
    const falseTruthiness = literalTruthiness(table, whenFalse, ctx);
    return trueTruthiness !== undefined && trueTruthiness === falseTruthiness
      ? trueTruthiness : undefined;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = table.operatorKinds[node];
    const left = table.firstChildren[node];
    const right = table.nextSiblings[left];
    let leftValue = left;
    let rightValue = right;
    while (table.kinds[leftValue] === SyntaxKind.ParenthesizedExpression ||
        table.kinds[leftValue] === SyntaxKind.AsExpression ||
        table.kinds[leftValue] === SyntaxKind.NonNullExpression ||
        table.kinds[leftValue] === SyntaxKind.SatisfiesExpression)
      leftValue = table.firstChildren[leftValue];
    while (table.kinds[rightValue] === SyntaxKind.ParenthesizedExpression ||
        table.kinds[rightValue] === SyntaxKind.AsExpression ||
        table.kinds[rightValue] === SyntaxKind.NonNullExpression ||
        table.kinds[rightValue] === SyntaxKind.SatisfiesExpression)
      rightValue = table.firstChildren[rightValue];
    const leftKind = table.kinds[leftValue];
    const rightKind = table.kinds[rightValue];
    const leftNumeric = leftKind === SyntaxKind.NumericLiteral ||
      leftKind === SyntaxKind.BigIntLiteral || leftKind === SyntaxKind.PrefixUnaryExpression;
    const rightNumeric = rightKind === SyntaxKind.NumericLiteral ||
      rightKind === SyntaxKind.BigIntLiteral || rightKind === SyntaxKind.PrefixUnaryExpression;
    const leftComparable = leftNumeric || leftKind === SyntaxKind.TrueKeyword ||
      leftKind === SyntaxKind.FalseKeyword || leftKind === SyntaxKind.NullKeyword;
    const rightComparable = rightNumeric || rightKind === SyntaxKind.TrueKeyword ||
      rightKind === SyntaxKind.FalseKeyword || rightKind === SyntaxKind.NullKeyword;
    if (leftComparable && rightComparable &&
        (leftNumeric && rightNumeric || leftKind === rightKind)) {
      const a = leftNumeric ? literalNumberValue(table, left) :
        leftKind === SyntaxKind.NullKeyword ? null : leftKind === SyntaxKind.TrueKeyword;
      const b = rightNumeric ? literalNumberValue(table, right) :
        rightKind === SyntaxKind.NullKeyword ? null : rightKind === SyntaxKind.TrueKeyword;
      if (typeof a === "number" && typeof b === "number" ||
          typeof a === "bigint" && typeof b === "bigint" ||
          typeof a === "boolean" && typeof b === "boolean" || a === null && b === null) {
        if (operator === SyntaxKind.EqualsEqualsEqualsToken || operator === SyntaxKind.EqualsEqualsToken) return a === b;
        if (operator === SyntaxKind.ExclamationEqualsEqualsToken || operator === SyntaxKind.ExclamationEqualsToken) return a !== b;
        if (typeof a === "number" && typeof b === "number" ||
            typeof a === "bigint" && typeof b === "bigint") {
          if (operator === SyntaxKind.LessThanToken) return a < b;
          if (operator === SyntaxKind.LessThanEqualsToken) return a <= b;
          if (operator === SyntaxKind.GreaterThanToken) return a > b;
          if (operator === SyntaxKind.GreaterThanEqualsToken) return a >= b;
        }
      }
    }
    if (operator === SyntaxKind.QuestionQuestionToken) {
      const leftNullish = literalNullish(table, left, ctx);
      if (leftNullish === true) return literalTruthiness(table, right, ctx);
      if (leftNullish === false) return literalTruthiness(table, left, ctx);
      // A nullish left value is falsy; a non-nullish left value is returned.
      const leftTruthiness = literalTruthiness(table, left, ctx);
      const rightTruthiness = literalTruthiness(table, right, ctx);
      if (leftTruthiness === true) return true;
      if (leftTruthiness !== undefined && leftTruthiness === rightTruthiness)
        return leftTruthiness;
    }
    if (operator === SyntaxKind.AmpersandAmpersandToken ||
        operator === SyntaxKind.BarBarToken) {
      const left = table.firstChildren[node];
      const right = table.nextSiblings[left];
      const leftTruthiness = literalTruthiness(table, left, ctx);
      if (operator === SyntaxKind.AmpersandAmpersandToken) {
        if (leftTruthiness === false) return false;
        if (leftTruthiness === true) return literalTruthiness(table, right, ctx);
        // Either the left side is falsy, or the right side is returned.
        if (literalTruthiness(table, right, ctx) === false) return false;
      } else {
        if (leftTruthiness === true) return true;
        if (leftTruthiness === false) return literalTruthiness(table, right, ctx);
        // Either the left side is truthy, or the right side is returned.
        if (literalTruthiness(table, right, ctx) === true) return true;
      }
    }
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const numericValue = literalNumberValue(table, node);
    if (numericValue !== undefined) return numericValue !== 0;
    const operator = table.operatorKinds[node];
    let operand = table.firstChildren[node];
    while (table.kinds[operand] === SyntaxKind.ParenthesizedExpression ||
        table.kinds[operand] === SyntaxKind.AsExpression ||
        table.kinds[operand] === SyntaxKind.NonNullExpression ||
        table.kinds[operand] === SyntaxKind.SatisfiesExpression)
      operand = table.firstChildren[operand];
    if (operator === SyntaxKind.ExclamationToken) {
      const operandTruthiness = literalTruthiness(table, operand, ctx);
      return operandTruthiness === undefined ? undefined : !operandTruthiness;
    }
    if (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken) {
      const numericValue = literalNumberValue(table, node);
      if (numericValue !== undefined) return numericValue !== 0;
    }
    if (operator === SyntaxKind.TildeToken) {
      let valueNode = operand;
      let negative = false;
      if (table.kinds[valueNode] === SyntaxKind.PrefixUnaryExpression &&
          table.operatorKinds[valueNode] === SyntaxKind.MinusToken) {
        negative = true;
        valueNode = table.firstChildren[valueNode];
        while (table.kinds[valueNode] === SyntaxKind.ParenthesizedExpression ||
            table.kinds[valueNode] === SyntaxKind.AsExpression ||
            table.kinds[valueNode] === SyntaxKind.NonNullExpression ||
            table.kinds[valueNode] === SyntaxKind.SatisfiesExpression)
          valueNode = table.firstChildren[valueNode];
      }
      if (table.kinds[valueNode] === SyntaxKind.BigIntLiteral) {
        const value = numericLiteralValue(table, valueNode);
        if (!Number.isSafeInteger(value)) return undefined;
        return negative ? value !== 1 : value !== -1;
      }
      if (table.kinds[valueNode] === SyntaxKind.NumericLiteral) {
        const value = numericLiteralValue(table, valueNode);
        return ~(negative ? -value : value) !== 0;
      }
    }
  }
  return undefined;
}

function tableObjectPropertyType(layout: number, propertyId: number, ctx: CompilerContext): string | undefined {
  if (layout < 0 || propertyId < 0) return undefined;
  const slot = objectPropertySlotById(layout, propertyId, ctx);
  if (slot < 0) return undefined;
  const propertyType = ctx.objectPropValueTypes[slot];
  if (propertyType === PROP_BOOLEAN) return "boolean";
  if (propertyType === PROP_NUMBER || propertyType === PROP_FLOAT) return "number";
  if (propertyType === PROP_STRING) return "string";
  if (propertyType === PROP_OBJECT) return "object";
  if (propertyType === PROP_UNDEFINED) return "undefined";
  return undefined;
}

export function tableIsNull(table: AstTable, index: number, ctx: CompilerContext): boolean {
  let node = index;
  while (node >= 0 && (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression))
    node = table.firstChildren[node];
  if (node < 0) return false;
  if (table.kinds[node] === SyntaxKind.NullKeyword) return true;
  if (table.kinds[node] !== SyntaxKind.Identifier) return false;
  const id = astNameId(table, node, ctx);
  return id >= 0 && ctx.nullVars[id] === 1;
}

export function tableTypeof(table: AstTable, index: number, ctx: CompilerContext): string | undefined {
  return tableTypeofImpl(table, index, ctx, []);
}

function tableTypeofImpl(
  table: AstTable, index: number, ctx: CompilerContext, activeNodes: number[],
): string | undefined {
  let node = index;
  while (node !== -1 && (table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
      table.kinds[node] === SyntaxKind.AsExpression ||
      table.kinds[node] === SyntaxKind.NonNullExpression ||
      table.kinds[node] === SyntaxKind.SatisfiesExpression))
    node = table.firstChildren[node];
  if (node === -1) return undefined;
  for (let activeIndex = 0; activeIndex < activeNodes.length; activeIndex++)
    if (activeNodes[activeIndex] === node) return undefined;
  activeNodes.push(node);
  try {
  const kind = table.kinds[node];
  index = node;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression) return "string";
  if (kind === SyntaxKind.NumericLiteral) return "number";
  if (kind === SyntaxKind.BigIntLiteral) return "bigint";
  if (kind === SyntaxKind.RegularExpressionLiteral) return "object";
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) return "boolean";
  if (kind === SyntaxKind.NullKeyword || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression) return "object";
  if (kind === SyntaxKind.CallExpression) {
    const callee = table.firstChildren[index];
    if (callee === -1) return undefined;
    if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
      const receiver = table.firstChildren[callee];
      const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
      if (receiver !== -1 && property !== -1 &&
          table.kinds[receiver] === SyntaxKind.Identifier &&
          astTextEquals(table, receiver, "Math") === true && astTextEquals(table, property, "max") === true)
        return "number";
      return undefined;
    }
    if (table.kinds[callee] !== SyntaxKind.Identifier) return undefined;
    const functionId = astNameId(table, callee, ctx);
    if (functionId < 0) return undefined;
    for (let declaration = table.firstChildren[0]; declaration !== -1; declaration = table.nextSiblings[declaration]) {
      if (table.kinds[declaration] !== SyntaxKind.FunctionDeclaration) continue;
      const name = table.firstChildren[declaration];
      if (name === -1 || astNameId(table, name, ctx) !== functionId) continue;
      let body = name;
      while (body !== -1 && table.kinds[body] !== SyntaxKind.Block)
        body = table.nextSiblings[body];
      if (body === -1) return undefined;
      let inferred: string | undefined;
      const pending = [body];
      while (pending.length) {
        const current = pending.pop()!;
        if (current !== body && table.kinds[current] === SyntaxKind.FunctionDeclaration) continue;
        if (table.kinds[current] === SyntaxKind.ReturnStatement) {
          const value = table.firstChildren[current];
          const result = value === -1 ? "undefined" : tableTypeofImpl(table, value, ctx, activeNodes);
          if (result === undefined || inferred !== undefined && inferred !== result) return undefined;
          inferred = result;
          continue;
        }
        for (let child = table.firstChildren[current]; child !== -1; child = table.nextSiblings[child])
          pending.push(child);
      }
      return inferred;
    }
    return undefined;
  }
  if (kind === SyntaxKind.FunctionExpression || kind === SyntaxKind.ArrowFunction ||
      kind === SyntaxKind.ClassExpression) return "function";
  if (kind === SyntaxKind.DeleteExpression) return "boolean";
  if (kind === SyntaxKind.TypeOfExpression) return "string";
  if (kind === SyntaxKind.VoidExpression) return "undefined";
  if (kind === SyntaxKind.PropertyAccessExpression) {
    // Preserve the declared primitive type of statically-known object fields.
    // Arithmetic consumers can then widen boolean properties to number rather
    // than treating the property as an unknown/non-numeric value.
    if ((table.flags[index] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
    const receiver = table.firstChildren[index];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver !== -1 && property !== -1) {
      const layout = objectValueLayout(table, receiver, ctx);
      const propertyId = astNameId(table, property, ctx);
      const propertyType = tableObjectPropertyType(layout, propertyId, ctx);
      if (propertyType !== undefined) return propertyType;
    }
    return undefined;
  }
  if (kind === SyntaxKind.ElementAccessExpression) {
    if ((table.flags[node] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
    const receiver = table.firstChildren[node];
    const argument = receiver < 0 ? -1 : table.nextSiblings[receiver];
    if (receiver < 0 || argument < 0) return undefined;

    const key = staticElementPropertyKey(table, argument, ctx);
    if (key === undefined) return undefined;

    const layout = objectValueLayout(table, receiver, ctx);
    if (layout < 0) return undefined;
    const propertyId = writeIntern(key, ctx);
    const slot = objectPropertySlotById(layout, propertyId, ctx);
    if (slot < 0) {
      if ([
        "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
        "__proto__", "constructor", "hasOwnProperty", "isPrototypeOf",
        "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
      ].includes(key)) return undefined;
      return "undefined";
    }
    return tableObjectPropertyType(layout, propertyId, ctx);
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[index];
    const whenTrue = table.nextSiblings[condition];
    const whenFalse = table.nextSiblings[whenTrue];
    let test = condition;
    while (table.kinds[test] === SyntaxKind.ParenthesizedExpression)
      test = table.firstChildren[test];
    const knownCondition = literalTruthiness(table, test, ctx);
    if (knownCondition === true) return tableTypeofImpl(table, whenTrue, ctx, activeNodes);
    if (knownCondition === false) return tableTypeofImpl(table, whenFalse, ctx, activeNodes);
    const trueType = tableTypeofImpl(table, whenTrue, ctx, activeNodes);
    const falseType = tableTypeofImpl(table, whenFalse, ctx, activeNodes);
    return trueType !== undefined && trueType === falseType ? trueType : undefined;
  }
  if (kind === SyntaxKind.DeleteExpression) return "boolean";
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = table.operatorKinds[index];
    if (operator === SyntaxKind.EqualsEqualsToken || operator === SyntaxKind.EqualsEqualsEqualsToken ||
        operator === SyntaxKind.ExclamationEqualsToken || operator === SyntaxKind.ExclamationEqualsEqualsToken ||
        operator === SyntaxKind.LessThanToken || operator === SyntaxKind.LessThanEqualsToken ||
        operator === SyntaxKind.GreaterThanToken || operator === SyntaxKind.GreaterThanEqualsToken ||
        operator === SyntaxKind.InKeyword) return "boolean";
    if (operator === SyntaxKind.QuestionQuestionToken) {
      const left = table.firstChildren[index];
      const right = table.nextSiblings[left];
      const leftNullish = literalNullish(table, left, ctx);
      if (leftNullish === true) return tableTypeofImpl(table, right, ctx, activeNodes);
      if (leftNullish === false || literalTruthiness(table, left, ctx) === true)
        return tableTypeofImpl(table, left, ctx, activeNodes);
      const leftType = tableTypeofImpl(table, left, ctx, activeNodes);
      const rightType = tableTypeofImpl(table, right, ctx, activeNodes);
      return leftType !== undefined && leftType === rightType ? leftType : undefined;
    }
    if (operator === SyntaxKind.AmpersandAmpersandToken ||
        operator === SyntaxKind.BarBarToken) {
      const left = table.firstChildren[index];
      const right = table.nextSiblings[left];
      const leftTruthiness = literalTruthiness(table, left, ctx);
      if (operator === SyntaxKind.AmpersandAmpersandToken && leftTruthiness === true) return tableTypeofImpl(table, right, ctx, activeNodes);
      if (operator === SyntaxKind.AmpersandAmpersandToken && leftTruthiness === false) return tableTypeofImpl(table, left, ctx, activeNodes);
      if (operator === SyntaxKind.BarBarToken && leftTruthiness === true) return tableTypeofImpl(table, left, ctx, activeNodes);
      if (operator === SyntaxKind.BarBarToken && leftTruthiness === false) return tableTypeofImpl(table, right, ctx, activeNodes);
      // Whichever operand is selected, equal operand types remain invariant.
      const leftType = tableTypeofImpl(table, left, ctx, activeNodes);
      const rightType = tableTypeofImpl(table, right, ctx, activeNodes);
      return leftType !== undefined && leftType === rightType ? leftType : undefined;
    }
    if (operator === SyntaxKind.PlusToken &&
        (tableTypeofImpl(table, table.firstChildren[index], ctx, activeNodes) === "string" ||
         tableTypeofImpl(table, table.nextSiblings[table.firstChildren[index]], ctx, activeNodes) === "string"))
      return "string";
    return "number";
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) return "number";
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[index];
    if (operator === SyntaxKind.ExclamationToken) return "boolean";
    let operand = table.firstChildren[index];
    while (operand !== -1 && (table.kinds[operand] === SyntaxKind.ParenthesizedExpression ||
        table.kinds[operand] === SyntaxKind.AsExpression ||
        table.kinds[operand] === SyntaxKind.NonNullExpression ||
        table.kinds[operand] === SyntaxKind.SatisfiesExpression))
      operand = table.firstChildren[operand];
    if (operand !== -1 && table.kinds[operand] === SyntaxKind.BigIntLiteral) {
      if (operator === SyntaxKind.MinusToken || operator === SyntaxKind.TildeToken) return "bigint";
      if (operator === SyntaxKind.PlusToken) return undefined;
    }
    return "number";
  }
  if (kind === SyntaxKind.Identifier) {
    if (astTextEquals(table, index, "undefined")) return "undefined";
    if (astTextEquals(table, index, "NaN") || astTextEquals(table, index, "Infinity")) return "number";
    if (astTextEquals(table, index, "console") || astTextEquals(table, index, "process") ||
        astTextEquals(table, index, "Bun")) return "object";
    const id = astNameId(table, index, ctx);
    if (id !== -1 && readNumericConstant(id, ctx) !== undefined) return "number";
    if (id !== -1 && (ctx.runtimeStringVars[id] ||
        (readU32(ctx.stringVals, id) !== undefined && readU32(ctx.stringVals, id) !== 0)))
      return "string";
    if (id !== -1 && ctx.undefinedVars[id] === 1) return "undefined";
    if (id !== -1 && ctx.nullVars[id] === 1) return "object";
    if (id !== -1 && ctx.booleanVars[id] === 1) return "boolean";
    if (id !== -1 && ctx.activeFunction !== undefined && ctx.activeFunction >= 0) {
      const fi = ctx.activeFunction;
      const start = ctx.funcParamStarts[fi] ?? 0;
      const count = ctx.funcParamCounts[fi] ?? 0;
      for (let parameterIndex = 0; parameterIndex < count; parameterIndex++) {
        if (ctx.funcParamNames[start + parameterIndex] !== id) continue;
        const source = ctx.funcSources[fi];
        if (source && "kinds" in source)
          return functionParameterType(source, ctx.funcStmts[fi], parameterIndex);

        if (source && source.kind === SyntaxKind.SourceFile) {
          const statementIndex = ctx.funcStmts[fi];
          const statement = Number.isInteger(statementIndex)
            ? source.statements[statementIndex] as any | undefined
            : undefined;
          const parameterType = statement?.parameters[parameterIndex]?.type;
          if (parameterType?.kind === SyntaxKind.BooleanKeyword) return "boolean";
          if (parameterType?.kind === SyntaxKind.NumberKeyword) return "number";
          if (parameterType?.kind === SyntaxKind.StringKeyword) return "string";
        }
        return undefined;
      }
    }
    if (id !== -1 && (ctx.objectLayouts[id] !== undefined || ctx.bufferSizes[id] !== undefined))
      return "object";
    if (id !== -1 && (ctx.integerVars[id] === 1 || ctx.floatVars[id] === 1))
      return "number";

    // Current lexical bindings take precedence over module functions and
    // declarations with the same interned name.
    const location = id < 0 ? undefined : readNameLocation(id, ctx);
    const isLocalBinding = location?.kind === "local";
    if (activeFunctionParameter(id, ctx) || isLocalBinding) return undefined;
    if (declaresFunctionById(table, id, ctx) || funcIndexById(id, ctx) !== -1)
      return "function";

    // Recover a module binding's initializer type only when no current
    // function-local binding shadows that name.
    if (id !== -1) {
      const pending = [table.firstChildren[0]];
      while (pending.length) {
        const current = pending.pop()!;
        if (current === -1) continue;
        const currentKind = table.kinds[current];
        if (currentKind === SyntaxKind.FunctionDeclaration ||
            currentKind === SyntaxKind.FunctionExpression ||
            currentKind === SyntaxKind.ArrowFunction) continue;
        if (currentKind === SyntaxKind.VariableDeclaration) {
          const nameNode = table.firstChildren[current];
          const initializer = nameNode === -1 ? -1 : table.nextSiblings[nameNode];
          if (nameNode !== -1 && astNameId(table, nameNode, ctx) === id &&
              initializer !== -1) {
            const initial = unwrapTableExpression(table, initializer);
            const initialKind = table.kinds[initial];
            if (initialKind === SyntaxKind.Identifier) {
              const initialId = astNameId(table, initial, ctx);
              if (initialId !== -1 && (ctx.runtimeStringVars[initialId] ||
                  (readU32(ctx.stringVals, initialId) !== undefined &&
                   readU32(ctx.stringVals, initialId) !== 0)))
                return "string";
              if (initialId !== -1 && initialId !== id) {
                const initialType = tableTypeofImpl(table, initial, ctx, activeNodes);
                if (initialType !== undefined) return initialType;
              }
            } else {
              const initialType = tableTypeofImpl(table, initial, ctx, activeNodes);
              if (initialType !== undefined) return initialType;
            }
          }
        }
        for (let child = table.firstChildren[current]; child !== -1; child = table.nextSiblings[child])
          pending.push(child);
      }
    }
  }
  return undefined;
  } finally {
    activeNodes.pop();
  }
}

function staticCallReturnsTruthy(expr: any, ctx: CompilerContext): boolean {
  if (!expr.expression?.kind === SyntaxKind.Identifier) return false;
  const fi = funcIndex(expr.expression.text, ctx);
  if (fi < 0) return false;
  const source = ctx.funcSources[fi];
  if (source && source.kind === SyntaxKind.SourceFile) {
    const statement = source.statements[ctx.funcStmts[fi]];
    if (!statement || !statement.kind === SyntaxKind.FunctionDeclaration || !statement.body) return false;
    const state: ReturnTruthinessState = { sawReturn: false, allTruthy: true, allTruthyStrings: true };
    scanTruthyReturns(statement.body, statement.body, ctx, state);
    return state.sawReturn && state.allTruthy;
  }
  // Native-compiler functions retain their source as an AstTable, not a
  // TypeScript SourceFile. Use the same conservative return analysis there.
  if (source && "kinds" in source) {
    const callName = expr.expression.text;
    for (let index = 0; index < source.kinds.length; index++) {
      if (source.kinds[index] !== SyntaxKind.CallExpression) continue;
      const callee = source.firstChildren[index];
      if (callee === -1 || source.kinds[callee] !== SyntaxKind.Identifier ||
          !astTextEquals(source, callee, callName)) continue;
      if (knownCallReturnsTruthyString(source, index, ctx)) return true;
    }
  }
  return false;
}

function staticExpressionTruthiness(expr: any, ctx: CompilerContext): boolean | undefined {
  const kind = expr.kind;
  if (kind === SyntaxKind.ParenthesizedExpression ||
      kind === SyntaxKind.AsExpression ||
      kind === SyntaxKind.TypeAssertionExpression ||
      kind === SyntaxKind.NonNullExpression ||
      kind === SyntaxKind.SatisfiesExpression)
    return staticExpressionTruthiness((expr as any).expression, ctx);
  if (kind === SyntaxKind.TrueKeyword) return true;
  if (kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword ||
      kind === SyntaxKind.VoidExpression) return false;
  if (kind === SyntaxKind.TemplateExpression) return true;
  if (kind === SyntaxKind.NumericLiteral)
    return Number((expr as any).text.replaceAll("_", "")) !== 0;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral)
    return (expr as any).text.length !== 0;
  if (kind === SyntaxKind.ArrayLiteralExpression || kind === SyntaxKind.ObjectLiteralExpression ||
      kind === SyntaxKind.FunctionExpression || kind === SyntaxKind.ArrowFunction)
    return true;
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expr as any;
    const value = staticExpressionTruthiness(unary.operand, ctx);
    if (unary.operator === SyntaxKind.ExclamationToken)
      return value === undefined ? undefined : !value;
    if (unary.operator === SyntaxKind.PlusToken || unary.operator === SyntaxKind.MinusToken ||
        unary.operator === SyntaxKind.TildeToken) {
      let operand: any = unary.operand;
      while (isTransparentExpression(operand)) operand = operand.expression;
      if (operand.kind === SyntaxKind.NumericLiteral) {
        const number = Number(operand.text.replaceAll("_", ""));
        const result = unary.operator === SyntaxKind.PlusToken ? +number
          : unary.operator === SyntaxKind.MinusToken ? -number : ~number;
        return result !== 0;
      }
      if (operand.kind === SyntaxKind.BigIntLiteral && unary.operator !== SyntaxKind.PlusToken) {
        const number = Number(operand.text.replaceAll("_", "").slice(0, -1));
        if (!Number.isSafeInteger(number)) return undefined;
        return unary.operator === SyntaxKind.MinusToken ? number !== 0 : number !== -1;
      }
    }
    return undefined;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const binary = expr as any;
    const left = staticExpressionTruthiness(binary.left, ctx);
    if (binary.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken) {
      if (left === false) return false;
      if (left === true) return staticExpressionTruthiness(binary.right, ctx);
    } else if (binary.operatorToken.kind === SyntaxKind.BarBarToken) {
      if (left === true) return true;
      if (left === false) return staticExpressionTruthiness(binary.right, ctx);
    }
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const conditional = expr as any;
    const condition = staticExpressionTruthiness(conditional.condition, ctx);
    if (condition !== undefined)
      return staticExpressionTruthiness(condition ? conditional.whenTrue : conditional.whenFalse, ctx);
    const whenTrue = staticExpressionTruthiness(conditional.whenTrue, ctx);
    const whenFalse = staticExpressionTruthiness(conditional.whenFalse, ctx);
    return whenTrue !== undefined && whenTrue === whenFalse ? whenTrue : undefined;
  }
  return undefined;
}

export function typeofExpression(expr: any, ctx: CompilerContext): string | undefined {
  const kind = expr.kind;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return typeofExpression((expr as any).expression, ctx);
  if (kind === SyntaxKind.ConditionalExpression) {
    const conditional = expr as any;
    const condition = staticExpressionTruthiness(conditional.condition, ctx);
    if (condition !== undefined)
      return typeofExpression(condition ? conditional.whenTrue : conditional.whenFalse, ctx);
    const whenTrue = typeofExpression(conditional.whenTrue, ctx);
    const whenFalse = typeofExpression(conditional.whenFalse, ctx);
    return whenTrue !== undefined && whenTrue === whenFalse ? whenTrue : undefined;
  }
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression) return "string";
  if (kind === SyntaxKind.NumericLiteral) return "number";
  if (kind === SyntaxKind.BigIntLiteral) return "bigint";
  if (kind === SyntaxKind.RegularExpressionLiteral) return "object";
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) return "boolean";
  if (kind === SyntaxKind.NullKeyword || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression) return "object";
  if (kind === SyntaxKind.FunctionExpression || kind === SyntaxKind.ArrowFunction) return "function";
  if (kind === SyntaxKind.TypeOfExpression) return "string";
  if (kind === SyntaxKind.VoidExpression) return "undefined";
  if (kind === SyntaxKind.DeleteExpression) return "boolean";
  if (kind === SyntaxKind.BinaryExpression) {
    const be = expr as any;
    if (be.operatorToken.kind === SyntaxKind.EqualsEqualsToken || be.operatorToken.kind === SyntaxKind.EqualsEqualsEqualsToken ||
        be.operatorToken.kind === SyntaxKind.ExclamationEqualsToken || be.operatorToken.kind === SyntaxKind.ExclamationEqualsEqualsToken ||
        be.operatorToken.kind === SyntaxKind.LessThanToken || be.operatorToken.kind === SyntaxKind.LessThanEqualsToken ||
        be.operatorToken.kind === SyntaxKind.GreaterThanToken || be.operatorToken.kind === SyntaxKind.GreaterThanEqualsToken)
      return "boolean";
    if (be.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken ||
        be.operatorToken.kind === SyntaxKind.BarBarToken) {
      const known = staticExpressionTruthiness(be.left, ctx);
      if (known !== undefined) {
        const selected = be.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken
          ? (known ? be.right : be.left)
          : (known ? be.left : be.right);
        return typeofExpression(selected, ctx);
      }
      const leftType = typeofExpression(be.left, ctx);
      const rightType = typeofExpression(be.right, ctx);
      return leftType !== undefined && leftType === rightType ? leftType : undefined;
    }
    return evalString(expr, ctx) !== null || be.operatorToken.kind === SyntaxKind.PlusToken &&
      (typeofExpression(be.left, ctx) === "string" || typeofExpression(be.right, ctx) === "string")
      ? "string" : "number";
  }
  if (kind === SyntaxKind.PrefixUnaryExpression)
    return (expr as any).operator === SyntaxKind.ExclamationToken ? "boolean" : "number";
  if (kind === SyntaxKind.PostfixUnaryExpression) return "number";
  if (kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(expr), ctx);
    if (identifierText(expr) === "undefined") return "undefined";
    if (identifierText(expr) === "NaN" || identifierText(expr) === "Infinity") return "number";
    if (identifierText(expr) === "console" || identifierText(expr) === "process" || identifierText(expr) === "Bun") return "object";
    if (id !== -1 && (ctx.runtimeStringVars[id] ||
        (readU32(ctx.stringVals, id) !== undefined && readU32(ctx.stringVals, id) !== 0)))
      return "string";
    if (id !== -1 && ctx.booleanVars[id] === 1) return "boolean";
    if (id !== -1 && (ctx.objectLayouts[id] !== undefined || ctx.bufferSizes[id] !== undefined))
      return "object";
    if (id !== -1 && (ctx.integerVars[id] === 1 || ctx.floatVars[id] === 1))
      return "number";
    const location = id < 0 ? undefined : readNameLocation(id, ctx);
    if (activeFunctionParameter(id, ctx) || location?.kind === "local") return undefined;
    if (funcIndex(identifierText(expr), ctx) !== -1) return "function";
    if (location !== undefined) return "number";
    return "undefined";
  }
  if (kind === SyntaxKind.CallExpression) {
    const callExpr = expr as any;
    if (callExpr.expression.kind === SyntaxKind.PropertyAccessExpression) {
      const access = callExpr.expression as any;
      return access.expression.kind === SyntaxKind.Identifier &&
        identifierText(access.expression as any) === "Math" &&
        identifierText(access.name) === "max" ? "number" : undefined;
    }
    if (callExpr.expression.kind !== SyntaxKind.Identifier) return undefined;
    const fi = funcIndex(identifierText(callExpr.expression as any), ctx);
    if (fi < 0) return undefined;
    const source = ctx.funcSources[fi] as any | undefined;
    const statement = source?.statements[ctx.funcStmts[fi]];
    if (!statement || statement.kind !== SyntaxKind.FunctionDeclaration) return undefined;
    const fn = statement as any;
    if (!fn.body) return undefined;
    const state: TypeofReturnState = { inferred: undefined, foundReturn: false };
    scanTypeofReturns(fn.body, fn.body, ctx, state);
    return state.foundReturn ? state.inferred : "undefined";
  }
  return undefined;
}
