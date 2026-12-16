import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import { cmp, cmpJccFalse, jccFalse, jmp, patchJump } from "./control-flow";
import { CMP_NE } from "./ops";

type ResolvedCondition = { left: { reg: number }; right: { reg: number } | { imm: number }; jcc: number };

export interface ConditionalExpressionCallbacks {
  evaluate: (dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => boolean;
  resolveCondition: (expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => ResolvedCondition | undefined;
}

function resolveConditionOrEvaluate(
  dest: number,
  conditionExpression: ts.Expression | AstTable,
  source: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  callbacks: ConditionalExpressionCallbacks,
): ResolvedCondition | undefined {
  const checkpoint = ctx.instructs.length;
  const condition = index >= 0
    ? callbacks.resolveCondition(conditionExpression, ctx, index)
    : callbacks.resolveCondition(conditionExpression, ctx);
  if (condition) return condition;

  // A resolver may emit part of a comparison before discovering an
  // unsupported operand. Discard that partial path before evaluating the
  // complete condition through the general expression evaluator.
  ctx.instructs.length = checkpoint;
  const conditionRegister = dest === 10 ? 11 : 10;
  const evaluated = index >= 0
    ? callbacks.evaluate(conditionRegister, source, ctx, index)
    : callbacks.evaluate(conditionRegister, source, ctx);
  if (!evaluated) {
    // A failed fallback can also leave partial instructions behind.
    ctx.instructs.length = checkpoint;
    return undefined;
  }
  return {
    left: { reg: conditionRegister },
    right: { imm: 0 },
    jcc: cmpJccFalse(CMP_NE),
  };
}

function emitConditionalBranches(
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

function emitConditionalExpression(
  condition: ResolvedCondition,
  evaluateTrue: () => boolean,
  evaluateFalse: () => boolean,
  checkpoint: number,
  ctx: CompilerContext,
): boolean {
  try {
    if (emitConditionalBranches(condition, evaluateTrue, evaluateFalse, ctx)) return true;
  } catch (error) {
    // Exceptions during branch evaluation or jump patching must not leave
    // a partially emitted conditional in the output.
    ctx.instructs.length = checkpoint;
    throw error;
  }
  // A failed condition or arm must not leave a partial conditional in the output.
  ctx.instructs.length = checkpoint;
  return false;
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
    if (index >= table.nodeCount || table.kinds[index] !== SyntaxKind.ConditionalExpression) return false;
    const conditionIndex = table.firstChildren[index];
    if (conditionIndex < 0 || conditionIndex >= table.nodeCount) return false;
    const whenTrue = table.nextSiblings[conditionIndex];
    if (whenTrue < 0 || whenTrue >= table.nodeCount) return false;
    const whenFalse = table.nextSiblings[whenTrue];
    if (whenFalse < 0 || whenFalse >= table.nodeCount || table.nextSiblings[whenFalse] !== -1) return false;
    if (conditionIndex === whenTrue || conditionIndex === whenFalse || whenTrue === whenFalse) return false;
    if (table.owners[conditionIndex] !== index || table.owners[whenTrue] !== index ||
        table.owners[whenFalse] !== index) return false;
    const checkpoint = ctx.instructs.length;
    try {
      const condition = resolveConditionOrEvaluate(
        dest, table, table, ctx, conditionIndex, callbacks,
      );
      if (!condition) {
        ctx.instructs.length = checkpoint;
        return false;
      }
      return emitConditionalExpression(
        condition,
        () => callbacks.evaluate(dest, table, ctx, whenTrue),
        () => callbacks.evaluate(dest, table, ctx, whenFalse),
        checkpoint, ctx,
      );
    } catch (error) {
      // Condition resolution and fallback evaluation are part of the same
      // transaction as branch emission.
      ctx.instructs.length = checkpoint;
      throw error;
    }
  }

  const conditional = expression as ts.ConditionalExpression;
  const checkpoint = ctx.instructs.length;
  try {
    const condition = resolveConditionOrEvaluate(
      dest, conditional.condition, conditional.condition, ctx, -1, callbacks,
    );
    if (!condition) {
      ctx.instructs.length = checkpoint;
      return false;
    }
    return emitConditionalExpression(
      condition,
      () => callbacks.evaluate(dest, conditional.whenTrue, ctx),
      () => callbacks.evaluate(dest, conditional.whenFalse, ctx),
      checkpoint, ctx,
    );
  } catch (error) {
    ctx.instructs.length = checkpoint;
    throw error;
  }
}
