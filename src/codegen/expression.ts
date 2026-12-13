import { SyntaxKind } from "../parser/syntax";
import { CompilerContext } from "./context";
import { registerObjectLiteral } from "./object-literal";
import { Expr, Assignment } from "./eval";
import { NativeCall } from "./calls";
import { AstTable } from "../parser/ast";
import type * as ts from "typescript";

const R_RAX = 0;

export function visitExpressionStatement(index: number, expr: ts.Expression | AstTable, ctx: CompilerContext): boolean {
  const dest = R_RAX;
  const table = index >= 0 ? expr as AstTable : undefined;
  if (table) {
    let literal = index;
    while (table.kinds[literal] === SyntaxKind.ParenthesizedExpression)
      literal = table.firstChildren[literal];
    if (table.kinds[literal] === SyntaxKind.CallExpression)
      return NativeCall(dest, table, literal, ctx, true);
    if (table.kinds[literal] === SyntaxKind.ObjectLiteralExpression)
      return registerObjectLiteral(table, literal, ctx) !== undefined;
    if (table.kinds[index] === SyntaxKind.BinaryExpression) {
      if (Assignment(table, ctx, index)) return true;
    }
  }
  return Expr(dest, expr, ctx, index);
}
