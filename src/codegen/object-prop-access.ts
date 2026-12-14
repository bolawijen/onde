import { SyntaxKind } from "../parser/syntax";
import { lastChild, nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readIntern, readUtf8 } from "../name";
import type { CompilerContext } from "./context";
import { PROP_OBJECT } from "./tables";

export function resolvePropertyAccess(
  table: AstTable,
  index: number,
  ctx: CompilerContext,
): number | undefined {
  const properties: string[] = [];
  let node = index;

  while (table.kinds[node] === SyntaxKind.PropertyAccessExpression) {
    const base = table.firstChildren[node];
    const name = lastChild(table, node);
    if (base < 0 || name < 0) return undefined;
    properties.unshift(readUtf8(table.source, table.starts[name], nodeLength(table, name)));
    node = base;
  }

  if (table.kinds[node] !== SyntaxKind.Identifier) return undefined;
  const root = readUtf8(table.source, table.starts[node], nodeLength(table, node));
  const rootLayoutIndex = ctx.objectPropRootNames.indexOf(root);
  if (rootLayoutIndex === -1) return undefined;

  let layout = ctx.objectPropRootLayouts[rootLayoutIndex];
  for (let i = 0; i < properties.length; i++) {
    const propertyId = readIntern(properties[i], ctx);
    if (propertyId === -1) return undefined;
    const start = ctx.objectPropStarts[layout];
    const count = ctx.objectPropCounts[layout];
    if (start === undefined || count === undefined) return undefined;

    let slot = -1;
    for (let offset = 0; offset < count; offset++) {
      const candidate = start + offset;
      if (ctx.objectPropNames[candidate] === propertyId) {
        slot = candidate;
        break;
      }
    }
    if (slot === -1) return undefined;

    if (i < properties.length - 1) {
      if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT) return undefined;
      layout = ctx.objectPropObjectIds[slot];
      if (layout < 0) return undefined;
    } else {
      return ctx.objectPropValues[slot];
    }
  }

  return undefined;
}
