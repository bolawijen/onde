import * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameLocation, writeIntern } from "../name";
import { loadElem, movReg, movFloatImm, popReg, pushReg, storeElem, storeElemImm } from "./control-flow";
import { mmap } from "./syscall";
import { loadNameLocation } from "./local-storage";
import {
  allocObject, stringAddr, evalString, numericLiteral, objectLayoutForName,
  objectPropertySlot, createObjectLayout, PROP_OBJECT, PROP_NUMBER, PROP_STRING,
  PROP_BOOLEAN, PROP_FLOAT, PROP_FUNCTION, PROP_UNDEFINED, PROP_UNKNOWN,
} from "./tables";

const RAX = 0;
const R10 = 10;
const R11 = 11;
const MAX_ACCESS_DEPTH = 256;
const MAX_NESTING_DEPTH = 64;

export type ObjectAccess = { base: number; offset: number; slot: number };
type expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type ValueType = (expr: ts.Expression, ctx: CompilerContext) => string | undefined;
type FloatType = (expr: ts.Expression, ctx: CompilerContext) => boolean;

function unwrapObjectAccessExpression(expression: ts.Expression): ts.Expression {
  let node = expression;
  // This resolver consumes TypeScript AST nodes, not parser-table nodes.
  // Use TypeScript's predicates rather than the parser's separate SyntaxKind enum.
  while (ts.isParenthesizedExpression(node) ||
         ts.isAsExpression(node) ||
         ts.isNonNullExpression(node) ||
         ts.isSatisfiesExpression(node))
    node = node.expression;
  return node;
}

function objectAccessRoot(expr: ts.Expression, properties: string[]): string | undefined {
  let node = unwrapObjectAccessExpression(expr);
  while (node.kind === SyntaxKind.PropertyAccessExpression) {
    properties.unshift(identifierText((node as ts.PropertyAccessExpression).name));
    if (properties.length > MAX_ACCESS_DEPTH)
      throw new RangeError(`object property access exceeds maximum depth ${MAX_ACCESS_DEPTH}`);
    node = unwrapObjectAccessExpression((node as ts.PropertyAccessExpression).expression);
  }
  if (node.kind !== SyntaxKind.Identifier || properties.length === 0) return undefined;
  return identifierText(node as ts.Identifier);
}

function objectAccessPath(
  base: number, layout: number, properties: string[], index: number, ctx: CompilerContext,
): ObjectAccess | undefined {
  const slot = objectPropertySlot(layout, properties[index], ctx);
  if (slot < 0) return undefined;
  if (index === properties.length - 1)
    return { base, offset: (slot - ctx.objectPropStarts[layout]) * 8, slot };
  if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT) return undefined;
  loadElem(RAX, base, (slot - ctx.objectPropStarts[layout]) * 8, 8, false, ctx);
  layout = ctx.objectPropObjectIds[slot] ?? -1;
  if (layout < 0) return undefined;
  return objectAccessPath(RAX, layout, properties, index + 1, ctx);
}

function objectBaseRegister(root: string, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(readIntern(root, ctx), ctx);
  if (location !== undefined && location.kind === "global" && location.register !== undefined) return location.register;
  if (location) {
    loadNameLocation(8, location, ctx.functionFrame ?? undefined, ctx);
    return 8;
  }
  return undefined;
}

export function objectAccess(expr: ts.Expression, ctx: CompilerContext): ObjectAccess | undefined {
  const properties: string[] = [];
  const root = objectAccessRoot(expr, properties);
  if (root === undefined) return undefined;
  const layout = objectLayoutForName(root, ctx);
  const base = objectBaseRegister(root, ctx);
  if (layout < 0 || base === undefined) return undefined;
  return objectAccessPath(base, layout, properties, 0, ctx);
}

export function objectAssignments(expr: ts.ObjectLiteralExpression): ts.PropertyAssignment[] | undefined {
  for (const property of expr.properties)
    if (property.kind !== SyntaxKind.PropertyAssignment || property.name.kind !== SyntaxKind.Identifier)
      return undefined;
  return expr.properties as unknown as ts.PropertyAssignment[];
}

function staticExpressionTruthiness(expr: ts.Expression, ctx: CompilerContext): boolean | undefined {
  if (expr.kind === ts.SyntaxKind.ParenthesizedExpression)
    return staticExpressionTruthiness((expr as ts.ParenthesizedExpression).expression, ctx);
  if (expr.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (expr.kind === ts.SyntaxKind.FalseKeyword || expr.kind === ts.SyntaxKind.NullKeyword ||
      expr.kind === ts.SyntaxKind.Identifier &&
        identifierText(expr as ts.Identifier) === "undefined") return false;
  if (expr.kind === ts.SyntaxKind.NumericLiteral) {
    const value = numericLiteral(expr);
    return value === undefined ? undefined : value !== 0;
  }
  if (expr.kind === ts.SyntaxKind.StringLiteral || expr.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral ||
      expr.kind === ts.SyntaxKind.TemplateExpression) {
    const value = evalString(expr, ctx);
    return value === null ? undefined : value.length !== 0;
  }
  return undefined;
}

function objectPropType(expr: ts.Expression, ctx: CompilerContext, typeofExpression: ValueType, isFloat?: FloatType): number {
  const floatExpression = isFloat !== undefined && isFloat(expr, ctx);
  if (floatExpression) return PROP_FLOAT;
  // Exponentiation is a numeric operation even when its operands are
  // identifiers whose value types are not statically tracked.
  if (expr.kind === ts.SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const operator = binary.operatorToken.kind;
    if (operator === SyntaxKind.AsteriskAsteriskToken) return floatExpression ? PROP_FLOAT : PROP_NUMBER;
    if (operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.BarBarToken) {
      const known = staticExpressionTruthiness(binary.left, ctx);
      if (known !== undefined) {
        const selected = operator === SyntaxKind.AmpersandAmpersandToken
          ? (known ? binary.right : binary.left)
          : (known ? binary.left : binary.right);
        if (selected.kind === SyntaxKind.StringLiteral ||
            selected.kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
            selected.kind === SyntaxKind.TemplateExpression) return PROP_STRING;
        return objectPropType(selected, ctx, typeofExpression, isFloat);
      }
      // A runtime logical expression may return either operand. Without
      // a statically selected branch, do not claim a definite property type.
      return PROP_UNKNOWN;
    }
  }
  switch (typeofExpression(expr, ctx)) {
    case "number": return PROP_NUMBER;
    case "string": return PROP_STRING;
    case "object": return PROP_OBJECT;
    case "boolean": return PROP_BOOLEAN;
    case "function": return PROP_FUNCTION;
    case "undefined": return PROP_UNDEFINED;
    default: return PROP_UNKNOWN;
  }
}

export function initializeObject(
  base: number, layout: number, assignments: ts.PropertyAssignment[], ctx: CompilerContext,
  expr: expr, typeofExpression: ValueType, isFloat?: FloatType,
): boolean {
  if (ctx.objectDepth > MAX_NESTING_DEPTH)
    throw new RangeError(`object literal nesting exceeds maximum depth ${MAX_NESTING_DEPTH}`);
  ctx.objectInitIndices.push(0);
  while (ctx.objectInitIndices[ctx.objectInitIndices.length - 1] < assignments.length) {
    const value = assignments[ctx.objectInitIndices[ctx.objectInitIndices.length - 1]].initializer;
    const slot = ctx.objectPropStarts[layout] + ctx.objectInitIndices[ctx.objectInitIndices.length - 1];
    const offset = ctx.objectInitIndices[ctx.objectInitIndices.length - 1] * 8;
    const imm = numericLiteral(value);
    const string = evalString(value, ctx);
    if (imm !== undefined) {
      const isInteger = Number.isSafeInteger(imm) && !Object.is(imm, -0);
      ctx.objectPropValueTypes[slot] = isInteger ? PROP_NUMBER : PROP_FLOAT;
      ctx.objectPropValues[slot] = imm;
      if (isInteger) storeElemImm(base, offset, imm, 8, ctx);
      else {
        movFloatImm(RAX, imm, ctx);
        storeElem(base, offset, RAX, 8, ctx);
      }
    } else if (string !== null) {
      ctx.objectPropValueTypes[slot] = PROP_STRING;
      stringAddr(RAX, string, ctx);
      storeElem(base, offset, RAX, 8, ctx);
    } else if (value.kind === SyntaxKind.ObjectLiteralExpression) {
      const children = objectAssignments(value as ts.ObjectLiteralExpression);
      if (!children) { ctx.objectInitIndices.pop(); return false; }
      const childNames: number[] = [];
      for (const property of children)
        childNames.push(writeIntern(identifierText(property.name as ts.Identifier), ctx));
      const childLayout = createObjectLayout(childNames, ctx);
      ctx.objectPropValueTypes[slot] = PROP_OBJECT;
      ctx.objectPropObjectIds[slot] = childLayout;
      const childBase = base === R10 ? R11 : R10;
      pushReg(base, ctx);
      mmap(Math.max(8, childNames.length * 8), childBase, ctx);
      popReg(base, ctx);
      storeElem(base, offset, childBase, 8, ctx);
      pushReg(base, ctx);
      ctx.objectDepth++;
      const ok = initializeObject(childBase, childLayout, children, ctx, expr, typeofExpression, isFloat);
      ctx.objectDepth--;
      popReg(base, ctx);
      if (!ok) { ctx.objectInitIndices.pop(); return false; }
    } else {
      pushReg(base, ctx);
      if (expr(RAX, value, ctx)) {
        popReg(base, ctx);
        ctx.objectPropValueTypes[slot] = objectPropType(value, ctx, typeofExpression, isFloat);
        storeElem(base, offset, RAX, 8, ctx);
      } else popReg(base, ctx);
    }
    ctx.objectInitIndices[ctx.objectInitIndices.length - 1]++;
    }
  ctx.objectInitIndices.pop();
  return true;
}

export function allocateObject(name: string, properties: ts.PropertyAssignment[], ctx: CompilerContext): { base: number; layout: number } | undefined {
  const propertyIds: number[] = [];
  for (const property of properties)
    propertyIds.push(writeIntern(identifierText(property.name as ts.Identifier), ctx));
  const layout = ctx.objectPropStarts.length;
  const base = allocObject(name, propertyIds, ctx);
  if (base === undefined) return undefined;
  ctx.objectPropRootNames.push(name);
  ctx.objectPropRootLayouts.push(layout);
  return { base, layout };
}

export function storeObjectProperty(access: ObjectAccess, expr: ts.Expression, ctx: CompilerContext, evalExpr: expr, typeofExpression: ValueType, isFloat?: FloatType): boolean {
  const imm = numericLiteral(expr);
  if (imm !== undefined) {
    ctx.objectPropValues[access.slot] = imm;
    if (Number.isSafeInteger(imm) && !Object.is(imm, -0))
      storeElemImm(access.base, access.offset, imm, 8, ctx);
    else {
      movFloatImm(R11, imm, ctx);
      storeElem(access.base, access.offset, R11, 8, ctx);
    }
  }
  else {
    ctx.objectPropValues[access.slot] = undefined;
    pushReg(access.base, ctx);
    if (!evalExpr(R11, expr, ctx)) { popReg(access.base, ctx); return false; }
    popReg(R10, ctx);
    storeElem(R10, access.offset, R11, 8, ctx);
  }
  ctx.objectPropObjectIds[access.slot] = -1;
  ctx.objectPropValueTypes[access.slot] = objectPropType(expr, ctx, typeofExpression, isFloat);
  return true;
}

export function assignObjectVariable(name: string, properties: ts.PropertyAssignment[], ctx: CompilerContext, expr: expr, typeofExpression: ValueType): void {
  const allocated = allocateObject(name, properties, ctx);
  if (!allocated) return;
  initializeObject(allocated.base, allocated.layout, properties, ctx, expr, typeofExpression);
}
