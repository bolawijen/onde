import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { identifierText } from "../parser/identifier";
import { SyntaxKind } from "../parser/syntax";
import { readIntern, readNumericConstant } from "../name";
import { namespaceConstant } from "./context";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { loadElem, movImm, movFloatImm, movReg } from "./control-flow";
import { dataAddr } from "./tables";
import { objectAccess } from "./object";
import { getBlob, getBuffer, blobLength, blobType, bufferLength, evalString, objectPropertySlot, PROP_OBJECT } from "./tables";
import { nameValueRegister } from "./eval-storage";
import { objectReturnLayout } from "./eval-object-layout";
import { sourceUserCall } from "./calls";

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

export function tablePropertyAccess(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  const obj = table.firstChildren[index];
  const prop = table.nextSiblings[obj];
  if (table.kinds[obj] === SyntaxKind.Identifier) {
    const namespaceId = readIntern(astText(table, obj), ctx);
    const memberId = readIntern(astText(table, prop), ctx);
    const constantId = namespaceId === -1 || memberId === -1
      ? undefined
      : namespaceConstant(namespaceId, memberId, ctx);
    const constantValue = constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
    if (constantValue !== undefined) {
      if (Number.isSafeInteger(constantValue)) movImm(dest, constantValue, ctx);
      else movFloatImm(dest, constantValue, ctx);
      return true;
    }
    const constantReg = constantId === undefined ? undefined : nameValueRegister(constantId, dest, ctx);
    if (constantReg !== undefined) {
      movReg(dest, constantReg, ctx);
      return true;
    }
  }
  if (table.kinds[obj] === SyntaxKind.Identifier && astText(table, prop) === "length") {
    const buf = getBuffer(astText(table, obj), ctx);
    if (buf !== -1) {
      movImm(dest, bufferLength(buf, ctx), ctx);
      return true;
    }
  }

  const resolvedObject = tableObjectAccess(table, index, ctx, evaluate);
  if (resolvedObject) {
    loadElem(dest, resolvedObject.base, resolvedObject.offset, 8, false, ctx);
    return true;
  }

  const properties: string[] = [];
  let current = index;
  while (table.kinds[current] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[current];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1) return false;
    properties.unshift(astText(table, property));
    current = receiver;
  }
  if (properties.length > 0) {
    let layout = -1;
    let base: number | undefined;
    if (table.kinds[current] === SyntaxKind.Identifier) {
      const rootId = readIntern(astText(table, current), ctx);
      layout = rootId < 0 ? -1 : (ctx.objectLayouts[rootId] ?? -1);
      base = rootId < 0 ? undefined : nameValueRegister(rootId, 8, ctx);
    } else if (table.kinds[current] === SyntaxKind.CallExpression) {
      const callee = table.firstChildren[current];
      if (callee !== -1 && (table.kinds[callee] === SyntaxKind.Identifier ||
          table.kinds[callee] === SyntaxKind.PropertyAccessExpression)) {
        layout = objectReturnLayout(table, current, ctx);
        if (layout >= 0) {
          base = dest === 10 ? 11 : 10;
          if (!sourceUserCall(base, table, current, ctx, (target, ast, argument) =>
            evaluate(target, ast, ctx, argument))) return false;
        }
      }
    }
    if (layout >= 0 && base !== undefined) {
      for (let i = 0; i < properties.length; i++) {
        const slot = objectPropertySlot(layout, properties[i], ctx);
        if (slot < 0) return false;
        const offset = (slot - ctx.objectPropStarts[layout]) * 8;
        if (i === properties.length - 1) {
          loadElem(dest, base, offset, 8, false, ctx);
          return true;
        }
        const childLayout = ctx.objectPropObjectIds[slot];
        if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT || childLayout === undefined || childLayout < 0)
          return false;
        const nextBase = base === 10 ? 11 : 10;
        loadElem(nextBase, base, offset, 8, false, ctx);
        base = nextBase;
        layout = childLayout;
      }
    }
  }
  return false;
}


export function expressionPropertyAccess(
  dest: number, pa: ts.PropertyAccessExpression, ctx: CompilerContext,
): boolean {
  if (pa.expression.kind === SyntaxKind.Identifier) {
    const namespaceId = readIntern(identifierText(pa.expression as ts.Identifier), ctx);
    const memberId = readIntern(identifierText(pa.name), ctx);
    const constantId = namespaceId === -1 || memberId === -1
      ? undefined
      : namespaceConstant(namespaceId, memberId, ctx);
    const constantValue = constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
    if (constantValue !== undefined) {
      if (Number.isSafeInteger(constantValue)) movImm(dest, constantValue, ctx);
      else movFloatImm(dest, constantValue, ctx);
      return true;
    }
    const constantReg = constantId === undefined ? undefined : nameValueRegister(constantId, dest, ctx);
    if (constantReg !== undefined) {
      movReg(dest, constantReg, ctx);
      return true;
    }
  }
  const access = objectAccess(pa, ctx);
  if (access) {
    loadElem(dest, access.base, access.offset, 8, false, ctx);
    return true;
  }
  if (pa.expression.kind === SyntaxKind.Identifier) {
    const blob = getBlob(identifierText(pa.expression as ts.Identifier), ctx);
    if (blob !== -1) {
      if (identifierText(pa.name) === "size") { movImm(dest, blobLength(blob, ctx), ctx); return true; }
      if (identifierText(pa.name) === "type") {
        // Accommodated only when a type was given; otherwise a no-op zero.
        const type = blobType(blob, ctx);
        if (type >= 0) dataAddr(dest, type, ctx);
        else movImm(dest, 0, ctx);
        return true;
      }
    }
  }
  if (identifierText(pa.name) === "length") {
    if (pa.expression.kind === SyntaxKind.Identifier) {
      const buf = getBuffer(identifierText(pa.expression as ts.Identifier), ctx);
      if (buf !== -1) { movImm(dest, bufferLength(buf, ctx), ctx); return true; }
    }
    const str = evalString(pa.expression, ctx);
    if (str !== null) { movImm(dest, [...str].length, ctx); return true; }
  }
  return false;
}


/** Resolve an identifier-rooted table property chain to its runtime slot. */
export function tableObjectAccess(
  table: AstTable, index: number, ctx: CompilerContext,
  evaluate?: TableEvaluator,
): { base: number; offset: number; slot: number } | undefined {
  const properties: string[] = [];
  let root = index;
  while (table.kinds[root] === SyntaxKind.ParenthesizedExpression) {
    root = table.firstChildren[root];
    if (root === -1) return undefined;
  }
  while (table.kinds[root] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[root];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1) return undefined;
    properties.unshift(astText(table, property));
    root = receiver;
    while (table.kinds[root] === SyntaxKind.ParenthesizedExpression) {
      root = table.firstChildren[root];
      if (root === -1) return undefined;
    }
  }
  if (properties.length === 0) return undefined;
  let layout = -1;
  let base: number | undefined;
  if (table.kinds[root] === SyntaxKind.Identifier) {
    const rootId = readIntern(astText(table, root), ctx);
    layout = rootId < 0 ? -1 : (ctx.objectLayouts[rootId] ?? -1);
    base = rootId < 0 ? undefined : nameValueRegister(rootId, 8, ctx);
  } else if (table.kinds[root] === SyntaxKind.CallExpression && evaluate) {
    layout = objectReturnLayout(table, root, ctx);
    if (layout >= 0) {
      base = 10;
      if (!sourceUserCall(base, table, root, ctx, (target, ast, argument) =>
        evaluate(target, ast, ctx, argument))) return undefined;
    }
  }
  if (layout < 0 || base === undefined) return undefined;
  for (let i = 0; i < properties.length; i++) {
    const slot = objectPropertySlot(layout, properties[i], ctx);
    if (slot < 0) return undefined;
    const offset = (slot - ctx.objectPropStarts[layout]) * 8;
    if (i === properties.length - 1) return { base, offset, slot };
    const childLayout = ctx.objectPropObjectIds[slot];
    if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT || childLayout === undefined || childLayout < 0)
      return undefined;
    const nextBase = base === 10 ? 11 : 10;
    loadElem(nextBase, base, offset, 8, false, ctx);
    base = nextBase;
    layout = childLayout;
  }
  return undefined;
}
