import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import type { CompilerContext } from "./context";
import { astText, astNameId, astTextEquals } from "./ast-text";
import { constantNumber } from "./eval-constants";
import { objectValueLayout } from "./eval-object-layout";
import { objectPropertySlotById, PROP_NUMBER } from "./tables";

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
  return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
    operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.PercentToken ||
    operator === SyntaxKind.AmpersandToken || operator === SyntaxKind.BarToken ||
    operator === SyntaxKind.CaretToken || operator === SyntaxKind.LessThanLessThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanToken ||
    operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) &&
    isIntegerExpression(table, left, ctx) && isIntegerExpression(table, right, ctx);
}

function integerPropertyExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const receiver = table.firstChildren[index];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (property === -1) return false;
  // A property named length is numeric; expression lowering still decides
  // whether the particular receiver can be read.
  if (astTextEquals(table, property, "length") === true) return true;

  // Statically-known object slots preserve their numeric representation.
  // Only fold a slot as integer while its tracked value is itself an integer;
  // float slots and values invalidated by a runtime write stay conservative.
  const layout = objectValueLayout(table, receiver, ctx);
  if (layout < 0) return false;
  const propertyId = astNameId(table, property, ctx);
  const slot = objectPropertySlotById(layout, propertyId, ctx);
  return slot >= 0 && ctx.objectPropValueTypes[slot] === PROP_NUMBER &&
    Number.isSafeInteger(ctx.objectPropValues[slot]);
}

export function isIntegerExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  return integerConstantExpression(table, index, ctx) ||
    integerKindExpression(table, index, ctx);
}

function integerConstantExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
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
