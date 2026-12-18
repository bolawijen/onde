import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { tableTypeof } from "./call-types";
import { stringAddr } from "./tables";

export function typeofValue(
  dest: number, table: AstTable, ctx: CompilerContext, index: number,
): boolean {
  const type = index >= 0
    ? tableTypeof(table, table.firstChildren[index], ctx)
    : undefined;
  if (type === undefined) return false;
  stringAddr(dest, type, ctx);
  return true;
}
