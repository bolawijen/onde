import type { CompilerContext } from "./context";
import { cmpJccFalse, cmp, jccFalse, jmp, loadByte, movImm, patchJump } from "./control-flow";
import { CMP_EQ } from "./ops";
import { bunArg } from "./call-arguments";
import type { AstTable } from "../parser/ast";
import { stringLiteralValue } from "./eval-strings";

const R_R10 = 10;
const R_R11 = 11;

function finishArgvStringEquals(dest: number, mismatches: number[], ctx: CompilerContext): void {
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  for (const mismatch of mismatches) patchJump(mismatch, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

export function compareArgvString(dest: number, argvIndex: number, value: string, ctx: CompilerContext): boolean {
  if (dest === R_R10 || dest === R_R11) return false;
  bunArg(R_R10, argvIndex, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i < value.length; i++) {
    loadByte(R_R11, R_R10, i, ctx);
    cmp({ reg: R_R11 }, { imm: value.charCodeAt(i) }, ctx);
    mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
  }
  loadByte(R_R11, R_R10, value.length, ctx);
  cmp({ reg: R_R11 }, { imm: 0 }, ctx);
  mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
  finishArgvStringEquals(dest, mismatches, ctx);
  return true;
}

export function argvStringEquals(dest: number, table: AstTable, argIndex: number, literalIndex: number, ctx: CompilerContext): boolean {
  const value = stringLiteralValue(table, literalIndex);
  return value !== undefined && compareArgvString(dest, argIndex, value, ctx);
}
