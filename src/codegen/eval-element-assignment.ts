import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { getBuffer } from "./tables";
import { bufferStore } from "./array";

type ExpressionEvaluator = (dest: number, expression: ts.Expression, ctx: CompilerContext) => boolean;

export function assignElementExpression(
  assignment: ts.BinaryExpression, ctx: CompilerContext, evaluate: ExpressionEvaluator,
): boolean {
  if (assignment.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
  const left = assignment.left;
  if (left.kind !== SyntaxKind.ElementAccessExpression) return false;
  if (left.expression.kind !== SyntaxKind.Identifier) return false;

  const name = identifierText(left.expression as ts.Identifier);
  const buffer = getBuffer(name, ctx);
  return buffer !== -1 && bufferStore(name, left.argumentExpression, assignment.right, buffer, ctx, evaluate);
}
