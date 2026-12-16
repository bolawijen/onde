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
  if (condition !== undefined) {
    validateResolvedCondition(condition);
    return condition;
  }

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

function validateDestinationRegister(dest: number): void {
  if (!Number.isInteger(dest) || dest < 0 || dest > 15)
    throw new RangeError(`invalid conditional destination register: ${dest}`);
}

function validateResolvedCondition(condition: unknown): asserts condition is ResolvedCondition {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;

  if (!isObject(condition) || !isObject(condition.left) || !isObject(condition.right))
    throw new TypeError("invalid conditional comparison structure");

  if (!("reg" in condition.left))
    throw new TypeError("invalid conditional left operand");

  const leftRegister = condition.left.reg;
  if (typeof leftRegister !== "number" || !Number.isInteger(leftRegister) ||
      leftRegister < 0 || leftRegister > 15) {
    if (typeof leftRegister === "number")
      throw new RangeError(`invalid conditional comparison register: ${leftRegister}`);
    throw new TypeError("invalid conditional left register");
  }

  const hasRightRegister = "reg" in condition.right;
  const hasRightImmediate = "imm" in condition.right;
  if (hasRightRegister === hasRightImmediate)
    throw new TypeError("invalid conditional right operand");

  if (hasRightRegister) {
    const rightRegister = condition.right.reg;
    if (typeof rightRegister !== "number" || !Number.isInteger(rightRegister) ||
        rightRegister < 0 || rightRegister > 15) {
      if (typeof rightRegister === "number")
        throw new RangeError(`invalid conditional comparison register: ${rightRegister}`);
      throw new TypeError("invalid conditional right register");
    }
  } else {
    const immediate = condition.right.imm;
    if (typeof immediate !== "number" || !Number.isInteger(immediate) ||
        immediate < -0x80000000 || immediate > 0x7fffffff) {
      if (typeof immediate === "number")
        throw new RangeError(`conditional comparison immediate out of signed 32-bit range: ${immediate}`);
      throw new TypeError("invalid conditional comparison immediate");
    }
  }

  const opcode = condition.jcc;
  if (typeof opcode !== "number" || !Number.isInteger(opcode)) {
    throw new TypeError("invalid conditional jump opcode");
  }
  if (opcode !== 0x84 && opcode !== 0x85 && opcode !== 0x8c &&
      opcode !== 0x8d && opcode !== 0x8e && opcode !== 0x8f) {
    throw new RangeError(`invalid conditional jump opcode: ${opcode}`);
  }
}
function emitConditionalBranches(
  condition: ResolvedCondition,
  evaluateTrue: () => boolean,
  evaluateFalse: () => boolean,
  ctx: CompilerContext,
): boolean {
  validateResolvedCondition(condition);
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
  validateDestinationRegister(dest);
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
