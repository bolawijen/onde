import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { nativeTypeof, typeofExpression } from "./calls";
import { stringAddr } from "./tables";

export function lowerTypeofExpression(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  const table = index >= 0 ? expression as AstTable : undefined;
  const type = table
    ? nativeTypeof(table, table.firstChildren[index], ctx)
    : (expression as ts.TypeOfExpression).kind === SyntaxKind.TypeOfExpression
      ? typeofExpression((expression as ts.TypeOfExpression).expression, ctx)
      : undefined;
  if (type === undefined) return false;
  stringAddr(dest, type, ctx);
  return true;
}
