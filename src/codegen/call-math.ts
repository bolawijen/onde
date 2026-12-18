import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { typeScriptCallArguments } from "./call-spread";
import type { CompilerContext } from "./context";
import { warnUnsupported } from "../diagnostic";
import { maxExpressions } from "../plugins/math";
import { typeofExpression } from "./call-types";
import { resolveMember } from "../plugin";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

export function mathMaxCall(
  callee: ts.PropertyAccessExpression,
  callExpr: ts.CallExpression,
  ctx: CompilerContext,
  expr: Exprter,
  callExpression: (callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter) => number | undefined,
): number | undefined {
if (callee.kind === SyntaxKind.PropertyAccessExpression) {
  const access = callee;
  if (access.expression.kind === SyntaxKind.Identifier &&
      identifierText(access.expression) === "Math" &&
      access.name.kind === SyntaxKind.Identifier && identifierText(access.name) === "max") {
    if (!resolveMember("Math", "max", ctx)) {
      warnUnsupported(callee, "API Math.max() is not implemented or its plugin is disabled", ctx);
      return undefined;
    }
    const argumentsList = typeScriptCallArguments(callExpr);
    if (argumentsList === undefined) {
      warnUnsupported(callExpr, "Math.max spread arguments must come from array literals", ctx);
      return undefined;
    }
    for (let index = 0; index < argumentsList.length; index++) {
      const arg = argumentsList[index];
      if (typeofExpression(arg, ctx) !== "number") {
        warnUnsupported(arg, "Math.max arguments must be numeric expressions", ctx);
        return undefined;
      }
    }
    return maxExpressions(argumentsList, ctx, expr, callExpression);
  }

}
  return undefined;
}
