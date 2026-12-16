import * as ts from "../../lib/typescript.js";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { typeofExpression } from "./call-types";
import { tableTypeof } from "./call-types";
import { stringAddr } from "./tables";

export function typeofValue(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  const table = index >= 0 ? expression as AstTable : undefined;
  const type = table
    ? tableTypeof(table, table.firstChildren[index], ctx)
    : (expression as ts.TypeOfExpression).kind === ts.SyntaxKind.TypeOfExpression
      ? typeofExpression((expression as ts.TypeOfExpression).expression, ctx)
      : undefined;
  if (type === undefined) return false;
  stringAddr(dest, type, ctx);
  return true;
}
