import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import type { Operand } from "./control-flow";
import { cmp, jccFalse, jmp, patchJump } from "./control-flow";

type ResolvedCondition = { left: Operand; right: Operand; jcc: number };

export interface ConditionalExpressionCallbacks {
  evaluate: (dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => boolean;
  resolveCondition: (expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => ResolvedCondition | undefined;
}

export function lowerConditionalExpression(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  callbacks: ConditionalExpressionCallbacks,
): boolean {
  if (index >= 0) {
    const table = expression as AstTable;
    const conditionIndex = table.firstChildren[index];
    const whenTrue = table.nextSiblings[conditionIndex];
    const whenFalse = table.nextSiblings[whenTrue];
    const condition = callbacks.resolveCondition(table, ctx, conditionIndex);
    if (!condition) return false;
    cmp(condition.left, condition.right, ctx);
    const otherwise = jccFalse(condition.jcc, ctx);
    if (!callbacks.evaluate(dest, table, ctx, whenTrue)) return false;
    const done = jmp(ctx);
    patchJump(otherwise, ctx.instructs.length, ctx);
    if (!callbacks.evaluate(dest, table, ctx, whenFalse)) return false;
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  const conditional = expression as ts.ConditionalExpression;
  const condition = callbacks.resolveCondition(conditional.condition, ctx);
  if (!condition) return false;
  cmp(condition.left, condition.right, ctx);
  const otherwise = jccFalse(condition.jcc, ctx);
  if (!callbacks.evaluate(dest, conditional.whenTrue, ctx)) return false;
  const done = jmp(ctx);
  patchJump(otherwise, ctx.instructs.length, ctx);
  if (!callbacks.evaluate(dest, conditional.whenFalse, ctx)) return false;
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}
