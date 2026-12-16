import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { addImm, loadElem, storeElem, subImm } from "./control-flow";
import type { CompilerContext } from "./context";
import { objectAccess } from "./object";
import { tableObjectAccess } from "./eval-property-access";
import { PROP_NUMBER } from "./tables";

const UPDATE_RAX = 0;
const R_R10 = 10;

export function updateObjectPropertyByOne(expression: ts.Expression, increment: boolean, ctx: CompilerContext): boolean {
  const access = objectAccess(expression, ctx);
  if (!access) return false;
  loadElem(R_R10, access.base, access.offset, 8, false, ctx);
  if (increment) addImm(R_R10, 1, ctx);
  else subImm(R_R10, 1, ctx);
  storeElem(access.base, access.offset, R_R10, 8, ctx);
  ctx.objectPropValues[access.slot] = undefined;
  ctx.objectPropObjectIds[access.slot] = -1;
  ctx.objectPropValueTypes[access.slot] = PROP_NUMBER;
  return true;
}

export function updateTableObjectPropertyByOne(
  table: AstTable, index: number, increment: boolean, ctx: CompilerContext,
  evaluate?: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const access = tableObjectAccess(table, index, ctx, evaluate);
  if (!access) return false;
  loadElem(UPDATE_RAX, access.base, access.offset, 8, false, ctx);
  if (increment) addImm(UPDATE_RAX, 1, ctx);
  else subImm(UPDATE_RAX, 1, ctx);
  storeElem(access.base, access.offset, UPDATE_RAX, 8, ctx);
  ctx.objectPropValues[access.slot] = undefined;
  ctx.objectPropObjectIds[access.slot] = -1;
  ctx.objectPropValueTypes[access.slot] = PROP_NUMBER;
  return true;
}
