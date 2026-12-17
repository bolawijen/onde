import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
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
    for (let index = 0; index < callExpr.arguments.length; index++) {
      const arg = callExpr.arguments[index];
      if (typeofExpression(arg, ctx) !== "number")
        throw new TypeError("Math.max arguments must be numeric expressions");
    }
    return maxExpressions(callExpr.arguments, ctx, expr, callExpression);
  }

}
  return undefined;
}
