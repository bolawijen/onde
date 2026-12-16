import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { ARG_LIST, writeArg, writeArgList } from "./args";
import { writeExprArg } from "./call-argument-values";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

function isBunSpawnCall(callee: any): boolean {
  return callee.kind === SyntaxKind.PropertyAccessExpression &&
    (callee).name.kind === SyntaxKind.Identifier &&
    identifierText((callee).name) === "spawn" &&
    (callee).expression.kind === SyntaxKind.Identifier &&
    identifierText((callee).expression) === "Bun";
}

export function resolveArgList(callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter): number {
  const list = writeArgList(callExpr.arguments.length, ctx);
  const spawn = isBunSpawnCall(callExpr.expression);
  for (let i = 0; i < callExpr.arguments.length; i++) {
    if (spawn && i === 1 && callExpr.arguments[i].kind === SyntaxKind.ObjectLiteralExpression) {
      writeArg(list, i, ARG_LIST, writeArgList(0, ctx), ctx);
      continue;
    }
    writeExprArg(list, i, callExpr.arguments[i], ctx, expr);
  }
  return list;
}
