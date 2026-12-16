import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import {
  cmpJccFalse, jccFalse, jmp, load, movImm, patchJump,
} from "./control-flow";
import { CmpOp, cmpOpOf } from "./ops";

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
  // At process entry rsp points to argc, followed by argv[0]. In a function,
  // include both the call return address and the six saved variable registers.
  load(dest === CALL_R_R11 ? CALL_R_R10 : CALL_R_R11, 4, ctx.localNames ? 56 : 0, ctx);
  cmp({ reg: dest === CALL_R_R11 ? CALL_R_R10 : CALL_R_R11 }, { imm: index }, ctx);
  const missing = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
  load(dest, 4, (ctx.localNames ? 56 : 0) + index * 8, ctx);
  const done = jmp(ctx);
  patchJump(missing, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

