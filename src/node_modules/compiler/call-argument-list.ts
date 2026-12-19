import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { ARG_LIST, writeArg, writeArgList } from "./args";
import { writeExprArg } from "./call-argument-values";
import { typeScriptCallArguments } from "./call-spread";
import { warnUnsupported } from "../diagnostic";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

function isBunSpawnCall(callee: any): boolean {
  return callee.kind === SyntaxKind.PropertyAccessExpression &&
    (callee).name.kind === SyntaxKind.Identifier &&
    identifierText((callee).name) === "spawn" &&
    (callee).expression.kind === SyntaxKind.Identifier &&
    identifierText((callee).expression) === "Bun";
}

export function resolveArgList(
  callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter,
): number | undefined {
  const argumentsList = typeScriptCallArguments(callExpr);
  if (argumentsList === undefined) {
    warnUnsupported(callExpr, "spread call arguments must come from array literals", ctx);
    return undefined;
  }
  const list = writeArgList(argumentsList.length, ctx);
  const spawn = isBunSpawnCall(callExpr.expression);
  for (let i = 0; i < argumentsList.length; i++) {
    if (spawn && i === 1 && argumentsList[i].kind === SyntaxKind.ObjectLiteralExpression) {
      writeArg(list, i, ARG_LIST, writeArgList(0, ctx), ctx);
      continue;
    }
    writeExprArg(list, i, argumentsList[i], ctx, expr);
  }
  return list;
}
