import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import { SyntaxKind } from "../parser/syntax";
import { addImm, loadElem, storeElem, subImm } from "./control-flow";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { objectAccess } from "./object";
import { objectPropertySlot } from "./tables";
import { nameValueRegister } from "./eval-storage";

const R_RAX = 0;
const R_R10 = 10;

export function updateObjectPropertyByOne(expression: ts.Expression, increment: boolean, ctx: CompilerContext): boolean {
  const access = objectAccess(expression, ctx);
  if (!access) return false;
  loadElem(R_R10, access.base, access.offset, 8, false, ctx);
  if (increment) addImm(R_R10, 1, ctx);
  else subImm(R_R10, 1, ctx);
  storeElem(access.base, access.offset, R_R10, 8, ctx);
  return true;
}

export function updateTableObjectPropertyByOne(table: AstTable, index: number, increment: boolean, ctx: CompilerContext): boolean {
  const receiver = table.firstChildren[index];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || table.kinds[receiver] !== SyntaxKind.Identifier) return false;
  const rootId = readIntern(astText(table, receiver), ctx);
  const layout = rootId < 0 ? -1 : (ctx.objectLayouts[rootId] ?? -1);
  const base = rootId < 0 ? undefined : nameValueRegister(rootId, 8, ctx);
  if (layout < 0 || base === undefined) return false;
  const slot = objectPropertySlot(layout, astText(table, property), ctx);
  if (slot < 0) return false;
  const offset = (slot - ctx.objectPropStarts[layout]) * 8;
  loadElem(R_RAX, base, offset, 8, false, ctx);
  if (increment) addImm(R_RAX, 1, ctx);
  else subImm(R_RAX, 1, ctx);
  storeElem(base, offset, R_RAX, 8, ctx);
  return true;
}
