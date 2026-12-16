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

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validateResolvedCondition(condition: unknown): asserts condition is ResolvedCondition {
  if (!isRecordObject(condition) || !isRecordObject(condition.left) || !isRecordObject(condition.right))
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
function evaluateConditionalArm(
  dest: number, source: ts.Expression | AstTable, arm: number, ctx: CompilerContext,
  callbacks: ConditionalExpressionCallbacks, index: number,
): boolean {
  if (index >= 0) return callbacks.evaluate(dest, source, ctx, arm);
  const conditional = source as ts.ConditionalExpression;
  return callbacks.evaluate(dest, arm === 0 ? conditional.whenTrue : conditional.whenFalse, ctx);
}

function emitConditionalBranches(
  condition: ResolvedCondition, dest: number, source: ts.Expression | AstTable,
  whenTrue: number, whenFalse: number, ctx: CompilerContext,
  callbacks: ConditionalExpressionCallbacks, index: number,
): boolean {
  validateResolvedCondition(condition);
  cmp(condition.left, condition.right, ctx);
  const otherwise = jccFalse(condition.jcc, ctx);
  if (!evaluateConditionalArm(dest, source, whenTrue, ctx, callbacks, index)) return false;
  const done = jmp(ctx);
  patchJump(otherwise, ctx.instructs.length, ctx);
  if (!evaluateConditionalArm(dest, source, whenFalse, ctx, callbacks, index)) return false;
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function emitConditionalExpression(
  condition: ResolvedCondition, dest: number, source: ts.Expression | AstTable,
  whenTrue: number, whenFalse: number, ctx: CompilerContext,
  callbacks: ConditionalExpressionCallbacks, index: number, checkpoint: number,
): boolean {
  if (emitConditionalBranches(condition, dest, source, whenTrue, whenFalse, ctx, callbacks, index))
    return true;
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
        condition, dest, table, whenTrue, whenFalse, ctx, callbacks, index, checkpoint,
      );
    } catch (error) {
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
      condition, dest, conditional, 0, 1, ctx, callbacks, -1, checkpoint,
    );
  } catch (error) {
    ctx.instructs.length = checkpoint;
    throw error;
  }
}
