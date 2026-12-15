import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import type { Operand } from "./control-flow";
import { cmp, jccFalse, jmp, patchJump } from "./control-flow";

type ResolvedCondition = { left: Operand; right: Operand; jcc: number };

export interface ConditionalExpressionCallbacks {
  evaluate: (dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => boolean;
  resolveCondition: (expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => ResolvedCondition | undefined;
}

function emitConditionalBranches(
  dest: number,
  condition: ResolvedCondition,
  evaluateTrue: () => boolean,
  evaluateFalse: () => boolean,
  ctx: CompilerContext,
): boolean {
  cmp(condition.left, condition.right, ctx);
  const otherwise = jccFalse(condition.jcc, ctx);
  if (!evaluateTrue()) return false;
  const done = jmp(ctx);
  patchJump(otherwise, ctx.instructs.length, ctx);
  if (!evaluateFalse()) return false;
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

export function conditionalExpression(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  callbacks: ConditionalExpressionCallbacks,
): boolean {
  if (index >= 0) {
    const table = expression as AstTable;
    const conditionIndex = table.firstChildren[index];
    if (conditionIndex < 0) return false;
    let whenTrue = table.nextSiblings[conditionIndex];
    if (whenTrue >= 0 && table.kinds[whenTrue] === SyntaxKind.QuestionToken)
      whenTrue = table.nextSiblings[whenTrue];
    if (whenTrue < 0) return false;
    let whenFalse = table.nextSiblings[whenTrue];
    if (whenFalse >= 0 && table.kinds[whenFalse] === SyntaxKind.ColonToken)
      whenFalse = table.nextSiblings[whenFalse];
    if (whenFalse < 0 || table.nextSiblings[whenFalse] !== -1) return false;
    const condition = callbacks.resolveCondition(table, ctx, conditionIndex);
    if (!condition) return false;
    return emitConditionalBranches(
      dest, condition,
      () => callbacks.evaluate(dest, table, ctx, whenTrue),
      () => callbacks.evaluate(dest, table, ctx, whenFalse),
      ctx,
    );
  }

  const conditional = expression as ts.ConditionalExpression;
  const condition = callbacks.resolveCondition(conditional.condition, ctx);
  if (!condition) return false;
  return emitConditionalBranches(
    dest, condition,
    () => callbacks.evaluate(dest, conditional.whenTrue, ctx),
    () => callbacks.evaluate(dest, conditional.whenFalse, ctx),
    ctx,
  );
}
