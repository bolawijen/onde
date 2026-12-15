import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, writeIntern } from "../name";
import { readNameId } from "../name";
import { loadElem, movReg, popReg, pushReg, storeElem, storeElemImm } from "./control-flow";
import { mmap } from "./syscall";
import {
  allocObject, stringAddr, evalString, numericLiteral, objectLayoutForName,
  objectPropertySlot, createObjectLayout, PROP_OBJECT, PROP_NUMBER, PROP_STRING,
  PROP_BOOLEAN, PROP_FUNCTION, PROP_UNDEFINED, PROP_UNKNOWN,
} from "./tables";

const RAX = 0;
const R10 = 10;
const R11 = 11;
const MAX_ACCESS_DEPTH = 256;
const MAX_NESTING_DEPTH = 64;

export type ObjectAccess = { base: number; offset: number; slot: number };
type expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type ValueType = (expr: ts.Expression, ctx: CompilerContext) => string | undefined;

export function objectAccess(expr: ts.Expression, ctx: CompilerContext): ObjectAccess | undefined {
  const properties: string[] = [];
  let node: ts.Expression = expr;
  // console.log('[object access]', ctx, node)

  while (node.kind === SyntaxKind.PropertyAccessExpression) {
    properties.unshift(identifierText((node as ts.PropertyAccessExpression).name));
    if (properties.length > MAX_ACCESS_DEPTH)
      throw new RangeError(`object property access exceeds maximum depth ${MAX_ACCESS_DEPTH}`);
    node = (node as ts.PropertyAccessExpression).expression;
  }
  if (node.kind !== SyntaxKind.Identifier || properties.length === 0) return undefined;
  let root: any = identifierText(node as ts.Identifier);
  let layout = objectLayoutForName(root, ctx);
  root = readNameId(readIntern(root, ctx), ctx);
  if (layout < 0 || root === undefined) return undefined;

  const slots: number[] = [];
  const parentLayouts: number[] = [];
  for (let i = 0; i < properties.length; i++) {
    const slot = objectPropertySlot(layout, properties[i], ctx);
    if (slot < 0) return undefined;
    parentLayouts.push(layout);
    slots.push(slot);
    if (i < properties.length - 1) {
      const child = ctx.objectPropObjectIds[slot];
      if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT || child === undefined || child < 0) return undefined;
      layout = child;
    }
  }
  for (let i = 0; i < slots.length - 1; i++) {
    loadElem(RAX, root, (slots[i] - ctx.objectPropStarts[parentLayouts[i]]) * 8, 8, false, ctx);
    root = RAX;
  }
  const parentLayout = parentLayouts[parentLayouts.length - 1];
  return { base: root, offset: (slots[slots.length - 1] - ctx.objectPropStarts[parentLayout]) * 8, slot: slots[slots.length - 1] };
}

export function objectAssignments(expr: ts.ObjectLiteralExpression): ts.PropertyAssignment[] | undefined {
  if (expr.properties.some((property) => property.kind !== SyntaxKind.PropertyAssignment || property.name.kind !== SyntaxKind.Identifier))
    return undefined;
  return expr.properties as unknown as ts.PropertyAssignment[];
}

function objectPropType(expr: ts.Expression, ctx: CompilerContext, typeofExpression: ValueType): number {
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
  expr: expr, typeofExpression: ValueType,
): boolean {
  if (ctx.objectDepth > MAX_NESTING_DEPTH)
    throw new RangeError(`object literal nesting exceeds maximum depth ${MAX_NESTING_DEPTH}`);
  for (let i = 0; i < assignments.length; i++) {
    const value = assignments[i].initializer;
    const slot = ctx.objectPropStarts[layout] + i;
    const offset = i * 8;
    const imm = numericLiteral(value);
    const string = evalString(value, ctx);
    if (imm !== undefined) {
      ctx.objectPropValueTypes[slot] = PROP_NUMBER;
      ctx.objectPropValues[slot] = imm;
      storeElemImm(base, offset, imm, 8, ctx);
    } else if (string !== null) {
      ctx.objectPropValueTypes[slot] = PROP_STRING;
      stringAddr(RAX, string, ctx);
      storeElem(base, offset, RAX, 8, ctx);
    } else if (value.kind === SyntaxKind.ObjectLiteralExpression) {
      const children = objectAssignments(value as ts.ObjectLiteralExpression);
      if (!children) return false;
      const childNames = children.map((property) => writeIntern(identifierText(property.name as ts.Identifier), ctx));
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
      let ok = false;
      try {
        ok = initializeObject(childBase, childLayout, children, ctx, expr, typeofExpression);
      } finally {
        ctx.objectDepth--;
      }
      popReg(base, ctx);
      if (!ok) return false;
    } else if (expr(RAX, value, ctx)) {
      ctx.objectPropValueTypes[slot] = objectPropType(value, ctx, typeofExpression);
      storeElem(base, offset, RAX, 8, ctx);
    }
  }
  return true;
}

export function allocateObject(name: string, properties: ts.PropertyAssignment[], ctx: CompilerContext): { base: number; layout: number } | undefined {
  const propertyIds = properties.map((property) => writeIntern(identifierText(property.name as ts.Identifier), ctx));
  const layout = ctx.objectPropStarts.length;
  const base = allocObject(name, propertyIds, ctx);
  if (base === undefined) return undefined;
  ctx.objectPropRootNames.push(name);
  ctx.objectPropRootLayouts.push(layout);
  return { base, layout };
}

export function storeObjectProperty(access: ObjectAccess, expr: ts.Expression, ctx: CompilerContext, evalExpr: expr, typeofExpression: ValueType): boolean {
  const imm = numericLiteral(expr);
  if (imm !== undefined) {
    ctx.objectPropValues[access.slot] = imm;
    storeElemImm(access.base, access.offset, imm, 8, ctx);
  }
  else {
    ctx.objectPropValues[access.slot] = undefined;
    pushReg(access.base, ctx);
    if (!evalExpr(R11, expr, ctx)) { popReg(access.base, ctx); return false; }
    popReg(R10, ctx);
    storeElem(R10, access.offset, R11, 8, ctx);
  }
  ctx.objectPropObjectIds[access.slot] = -1;
  ctx.objectPropValueTypes[access.slot] = objectPropType(expr, ctx, typeofExpression);
  return true;
}

export function assignObjectVariable(name: string, properties: ts.PropertyAssignment[], ctx: CompilerContext, expr: expr, typeofExpression: ValueType): void {
  const allocated = allocateObject(name, properties, ctx);
  if (!allocated) return;
  initializeObject(allocated.base, allocated.layout, properties, ctx, expr, typeofExpression);
}
