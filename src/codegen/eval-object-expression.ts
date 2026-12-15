import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { materializeObjectLiteral } from "./object-literal";

type EvaluateExpression = (
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number,
) => boolean;

export function lowerObjectLiteralExpression(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  evaluate: EvaluateExpression,
): boolean {
  if (index < 0) return true;
  return materializeObjectLiteral(dest, expression as AstTable, index, ctx, (valueDest, ast, valueIndex, context) =>
    evaluate(valueDest, ast, context, valueIndex)) !== undefined;
}
