import { SyntaxKind } from "../parser/syntax";
import { AST_FLAG_OPTIONAL_ACCESS } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
import { funcIndexById } from "./functions";
import { astText, astNameId } from "./ast-text";
import { objectPropertySlotById, PROP_OBJECT } from "./tables";

/**
 * Resolve the statically-known layout of an object-valued argument.
 *
 * A function may return one of its parameters. In that case the call result
 * inherits the layout of the corresponding argument, including when the
 * argument is a nested property (for example identity(state.options)).
 */
export function objectValueLayout(table: AstTable, argument: number, ctx: CompilerContext): number {
  const properties: number[] = [];
  let root = argument;
  while (table.kinds[root] === SyntaxKind.ParenthesizedExpression ||
         table.kinds[root] === SyntaxKind.AsExpression ||
         table.kinds[root] === SyntaxKind.NonNullExpression ||
         table.kinds[root] === SyntaxKind.SatisfiesExpression) {
    root = table.firstChildren[root];
    if (root === -1) return -1;
  }
  while (table.kinds[root] === SyntaxKind.PropertyAccessExpression) {
    // Optional chains have a nullable result; never infer a definite object layout.
    if ((table.flags[root] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return -1;
    const receiver = table.firstChildren[root];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1) return -1;
    properties.push(astNameId(table, property, ctx));
    root = receiver;
    while (table.kinds[root] === SyntaxKind.ParenthesizedExpression ||
           table.kinds[root] === SyntaxKind.AsExpression ||
           table.kinds[root] === SyntaxKind.NonNullExpression ||
           table.kinds[root] === SyntaxKind.SatisfiesExpression) {
      root = table.firstChildren[root];
      if (root === -1) return -1;
    }
  }
  let layout = -1;
  if (table.kinds[root] === SyntaxKind.CallExpression) {
    layout = objectReturnLayout(table, root, ctx);
  } else if (table.kinds[root] === SyntaxKind.Identifier) {
    const rootId = astNameId(table, root, ctx);
    layout = -1;
    if (rootId >= 0) {
      const rootLayout = ctx.objectLayouts[rootId];
      if (rootLayout !== undefined) layout = rootLayout;
    }
    if (rootId >= 0 && ctx.activeFunction >= 0) {
      let start = ctx.funcParamStarts[ctx.activeFunction];
      if (start === undefined) start = 0;
      let count = ctx.funcParamCounts[ctx.activeFunction];
      if (count === undefined) count = 0;
      for (let parameter = 0; parameter < count; parameter++) {
        if (ctx.funcParamNames[start + parameter] !== rootId) continue;
        const layoutIndex = start + parameter;
        if (ctx.funcParamLayoutStates[layoutIndex] === 1)
          layout = ctx.funcParamLayoutIds[layoutIndex];
        break;
      }
    }
  } else if (table.kinds[root] === SyntaxKind.ConditionalExpression) {
    // Branches may have different root layouts while exposing the same
    // object layout through the requested property path.
    const condition = table.firstChildren[root];
    const whenTrue = condition === -1 ? -1 : table.nextSiblings[condition];
    const whenFalse = whenTrue === -1 ? -1 : table.nextSiblings[whenTrue];
    if (whenTrue !== -1 && whenFalse !== -1) {
      const trueLayout = resolveObjectPropertyPath(objectValueLayout(table, whenTrue, ctx), properties, ctx);
      const falseLayout = resolveObjectPropertyPath(objectValueLayout(table, whenFalse, ctx), properties, ctx);
      return trueLayout >= 0 && trueLayout === falseLayout ? trueLayout : -1;
    }
  }
  return resolveObjectPropertyPath(layout, properties, ctx);
}

function resolveObjectPropertyPath(layout: number, properties: number[], ctx: CompilerContext): number {
  if (layout < 0) return -1;
  // Properties are collected from the outside inward; walk them in
  // reverse so layout traversal still follows the root-to-leaf path.
  for (let i = properties.length - 1; i >= 0; i--) {
    const slot = objectPropertySlotById(layout, properties[i], ctx);
    if (slot < 0 || ctx.objectPropValueTypes[slot] !== PROP_OBJECT) return -1;
    const childLayout = ctx.objectPropObjectIds[slot];
    if (childLayout === undefined || childLayout < 0) return -1;
    layout = childLayout;
  }
  return layout;
}

function objectReturnParamLayout(table: AstTable, call: number, paramIndex: number, ctx: CompilerContext): number {
  if (paramIndex < 0) return -1;
  // Arguments are siblings of the original callee node. Do not start from the
  // unwrapped identifier/property node: wrappers own that node as a child, so
  // its sibling chain does not lead to the CallExpression arguments.
  const callee = table.firstChildren[call];
  let argument = callee === -1 ? -1 : table.nextSiblings[callee];
  for (let i = 0; i < paramIndex && argument !== -1; i++) argument = table.nextSiblings[argument];
  return argument === -1 ? -1 : objectValueLayout(table, argument, ctx);
}

function objectReturnMember(table: AstTable, callee: number, ctx: CompilerContext): number {
  if ((table.flags[callee] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return -1;
  const receiverNode = table.firstChildren[callee];
  const property = receiverNode === -1 ? -1 : table.nextSiblings[receiverNode];
  const receiver = unwrapExpression(table, receiverNode);
  if (receiver === -1 || property === -1) return -1;
  const namespaceId = astNameId(table, receiver, ctx);
  const memberId = astNameId(table, property, ctx);
  if (namespaceId < 0 || memberId < 0) return -1;
  const namespaceIndex = namespaceFunction(namespaceId, memberId, ctx);
  if (namespaceIndex !== undefined) return namespaceIndex;
  return funcIndexById(memberId, ctx);
}

function unwrapExpression(table: AstTable, node: number): number {
  while (node !== -1 && (
    table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[node] === SyntaxKind.AsExpression ||
    table.kinds[node] === SyntaxKind.NonNullExpression ||
    table.kinds[node] === SyntaxKind.SatisfiesExpression
  )) node = table.firstChildren[node];
  return node;
}

export function objectReturnLayout(table: AstTable, call: number, ctx: CompilerContext): number {
  const callee = unwrapExpression(table, table.firstChildren[call]);
  if (callee === -1) return -1;
  let fi = -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) {
    fi = funcIndexById(astNameId(table, callee, ctx), ctx);
  } else if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiverNode = table.firstChildren[callee];
    const receiver = unwrapExpression(table, receiverNode);
    if (receiver !== -1 && table.nextSiblings[receiverNode] !== -1 &&
        table.kinds[receiver] === SyntaxKind.Identifier)
      fi = objectReturnMember(table, callee, ctx);
  }
  if (fi < 0) return -1;
  const returnLayout = ctx.funcReturnLayouts[fi];
  if (returnLayout !== undefined && returnLayout >= 0) return returnLayout;
  let returnParamIndex = ctx.funcReturnParamIndices[fi];
  if (returnParamIndex === undefined) returnParamIndex = -1;
  return objectReturnParamLayout(table, call, returnParamIndex, ctx);
}
