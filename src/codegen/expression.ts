import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import { registerObjectLiteral } from "./object-literal";
import { expr, assignment } from "./eval";
import { sourceCall, sourceUserCall } from "./calls";
import { mapTableCall } from "../api/Map";
import { setTableCall } from "../api/Set";
import type { AstTable } from "../parser/ast";
import type * as ts from "typescript";

const EXPRESSION_R_RAX = 0;

export function visitExpressionStatement(index: number, expression: ts.Expression | AstTable, ctx: CompilerContext): boolean {
  const dest = EXPRESSION_R_RAX;
  const table = index >= 0 ? expression as AstTable : undefined;
  if (table) {
    let literal = index;
    while (table.kinds[literal] === SyntaxKind.ParenthesizedExpression)
      literal = table.firstChildren[literal];
    if (table.kinds[literal] === SyntaxKind.CallExpression) {
      const mapCall = mapTableCall(dest, table, literal, ctx, (target, source, context, argument) =>
        expr(target, source, context, argument));
      if (mapCall !== undefined) return mapCall;
      const setCall = setTableCall(dest, table, literal, ctx, (target, source, context, argument) =>
        expr(target, source, context, argument));
      if (setCall !== undefined) return setCall;
      return sourceUserCall(dest, table, literal, ctx, (target, source, argument) => expr(target, source, ctx, argument)) ||
        sourceCall(dest, table, literal, ctx, true,
          (target, source, context, argument) => expr(target, source, context, argument));
    }
    if (table.kinds[literal] === SyntaxKind.ObjectLiteralExpression)
      return registerObjectLiteral(table, literal, ctx) !== undefined;
    if (table.kinds[index] === SyntaxKind.BinaryExpression) {
      if (assignment(table, ctx, index)) return true;
    }
  }
  return expr(dest, expression, ctx, index);
}
