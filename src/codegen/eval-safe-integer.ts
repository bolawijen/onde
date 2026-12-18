import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astText, astTextEquals } from "./ast-text";
import type { CompilerContext } from "./context";
import { constantNumber } from "./eval-constants";
import { tableTypeof } from "./call-types";
import { CMP_LE, CMP_GE } from "./ops";
import {
  cmp, cmpJccFalse, jccFalse, jmp, movImm, patchJump,
} from "./control-flow";

const R10 = 10;
const R11 = 11;
type ExpressionEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type IntegerAnalysis = (table: AstTable, index: number, ctx: CompilerContext) => boolean;

function safeIntegerArgument(table: AstTable, index: number): number | undefined {
  const callee = table.firstChildren[index];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return undefined;
  const receiver = table.firstChildren[callee];
  if (receiver === -1 || table.kinds[receiver] !== SyntaxKind.Identifier ||
      astTextEquals(table, receiver, "Number") !== true) return undefined;
  const property = table.nextSiblings[receiver];
  if (property === -1 || astTextEquals(table, property, "isSafeInteger") !== true) return undefined;
  return table.nextSiblings[callee];
}

function safeIntegerConstant(dest: number, table: AstTable, argument: number, ctx: CompilerContext): boolean | undefined {
  const value = argument === -1 ? Number.NaN : constantNumber(table, argument, ctx);
  if (value === undefined) return undefined;
  movImm(dest, Number.isSafeInteger(value) ? 1 : 0, ctx);
  return true;
}

function safeIntegerBound(dest: number, ctx: CompilerContext, limit: number, condition: number): number {
  const scratch = dest === R10 ? R11 : R10;
  movImm(scratch, limit, ctx);
  cmp({ reg: dest }, { reg: scratch }, ctx);
  return jccFalse(cmpJccFalse(condition), ctx);
}

function checkSafeIntegerRange(dest: number, ctx: CompilerContext): void {
  const tooHigh = safeIntegerBound(dest, ctx, Number.MAX_SAFE_INTEGER, CMP_LE);
  const tooLow = safeIntegerBound(dest, ctx, Number.MIN_SAFE_INTEGER, CMP_GE);
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  const invalid = ctx.instructs.length;
  patchJump(tooHigh, invalid, ctx);
  patchJump(tooLow, invalid, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

export function safeIntegerCheck(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
  evaluate: ExpressionEvaluator, isInteger: IntegerAnalysis,
): boolean {
  const argument = safeIntegerArgument(table, index);
  if (argument === undefined) return false;
  // Number.isSafeInteger does not coerce booleans, strings, null, or objects.
  // constantNumber uses NaN as a non-number sentinel for several literals, so
  // classify known source types before folding a value from that helper.
  const argumentType = tableTypeof(table, argument, ctx);
  if (argumentType !== undefined && argumentType !== "number") return false;
  if (!isInteger(table, argument, ctx)) return false;
  if (safeIntegerConstant(dest, table, argument, ctx) !== undefined) return true;
  if (!evaluate(dest, table, ctx, argument)) return false;
  checkSafeIntegerRange(dest, ctx);
  return true;
}
