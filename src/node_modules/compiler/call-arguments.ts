import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import {
  cmp, cmpJccFalse, jccFalse, jmp, load, movImm, patchJump,
} from "./control-flow";
import { CMP_GE } from "./ops";
import { movPatch } from "./patch";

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
  // Native codegen receives an AstTable index; this TypeScript-AST adapter is retired.
  return undefined;
}

export function bunArg(dest: number, index: number, ctx: CompilerContext): void {
  const dataOffset = ctx.processStackBaseOffset;
  const displacement = index * 8;
  if (!Number.isSafeInteger(dataOffset) || dataOffset < 0 ||
      !Number.isSafeInteger(index) || index < 1 ||
      !Number.isSafeInteger(displacement) || displacement > 0x7fffffff)
    throw new RangeError("Bun.argv requires a valid process-entry stack base and index");

  // Read through the saved process-entry rsp, not the current rsp/rbp:
  // nested calls, temporary pushes, outgoing stack arguments, and function
  // frames must not change the location of the original argc/argv vector.
  const scratch: number[] = [];
  const candidates = [10, 11, 8, 9, 0];
  for (let index = 0; index < candidates.length; index++) {
    const register = candidates[index];
    if (register !== dest) scratch[scratch.length] = register;
  }
  const baseRegister = scratch[0];
  const countRegister = scratch[1];
  if (baseRegister === undefined || countRegister === undefined)
    throw new RangeError("Bun.argv has no available scratch registers");

  movPatch(baseRegister, dataOffset, ctx);
  load(baseRegister, baseRegister, 0, ctx);
  load(countRegister, baseRegister, 0, ctx);
  cmp({ reg: countRegister }, { imm: index }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_GE), ctx);
  load(dest, baseRegister, displacement, ctx);
  const done = jmp(ctx);
  patchJump(missing, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

