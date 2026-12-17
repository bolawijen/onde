import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import {
  cmp, cmpJccFalse, jccFalse, jmp, load, movImm, patchJump,
} from "./control-flow";
import { CMP_GE } from "./ops";

const CALL_R_R10 = 10;
const CALL_R_R11 = 11;

export function bunArgIndex(expr: ts.Expression): number | undefined {
  if (expr.kind !== SyntaxKind.ElementAccessExpression) return undefined;
  const access = expr;
  const base = access.expression;
  const index = access.argumentExpression;
  if (base.kind !== SyntaxKind.PropertyAccessExpression || !index || index.kind !== SyntaxKind.NumericLiteral)
    return undefined;
  const property = base;
  if (property.expression.kind !== SyntaxKind.Identifier ||
      identifierText(property.expression) !== "Bun" || property.name.kind !== SyntaxKind.Identifier ||
      identifierText(property.name) !== "argv")
    return undefined;
  const n = Number((index).text);
  return Number.isSafeInteger(n) && n >= 2 ? n : undefined;
}

export function bunArg(dest: number, index: number, ctx: CompilerContext): void {
  // RBP+16 is the caller's rsp at process entry for function bodies, and is
  // unaffected by local frames or temporary pushes. At module scope rsp moves
  // directly, so account for pushes emitted while evaluating the expression.
  const base = ctx.localNames ? 5 : 4;
  const baseOffset = ctx.localNames ? 16 : (ctx.stackPointerOffset ?? 0);
  const countRegister = dest === CALL_R_R11 ? CALL_R_R10 : CALL_R_R11;
  load(countRegister, base, baseOffset, ctx);
  cmp({ reg: countRegister }, { imm: index }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_GE), ctx);
  load(dest, base, baseOffset + index * 8, ctx);
  const done = jmp(ctx);
  patchJump(missing, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

